<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
    ? strtolower(trim($body['committee_id']))
    : '';
$fullName = isset($body['full_name']) && is_string($body['full_name'])
    ? trim($body['full_name'])
    : '';
$email = isset($body['email']) && is_string($body['email'])
    ? strtolower(trim($body['email']))
    : '';
$rawRoll = isset($body['roll_number']) && is_string($body['roll_number'])
    ? strtoupper(trim($body['roll_number']))
    : '';
$rank = isset($body['rank']) && is_string($body['rank'])
    ? strtolower(trim($body['rank']))
    : '';
$positionTitle = isset($body['position_title']) && is_string($body['position_title'])
    ? trim($body['position_title'])
    : '';
$rawDeptIds = isset($body['department_ids']) && is_array($body['department_ids'])
    ? $body['department_ids']
    : [];

if (!unitik_is_uuid($committeeId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id is required.']);
}
if ($fullName === '' || strlen($fullName) < 2 || strlen($fullName) > 100) {
    unitik_json(400, ['ok' => false, 'error' => 'Member full name (2–100 characters) is required.']);
}
if ($email === '' || strlen($email) > 255 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid member email is required.']);
}
if ($rawRoll !== '' && preg_match('/^[A-Z0-9][A-Z0-9\/_-]{1,49}$/', $rawRoll) !== 1) {
    unitik_json(400, ['ok' => false, 'error' => 'Roll number must be 2–50 letters/numbers (or leave blank for member to fill on first login).']);
}
if (strlen($positionTitle) > 100) {
    unitik_json(400, ['ok' => false, 'error' => 'Position title must be 100 characters or fewer.']);
}

$pdo = null;

try {
    $user = unitik_require_user();
    unitik_rate_limit('committee_invite', 30, 600, $user['id']);

    $pdo = db();
    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null) {
        unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this committee.']);
    }

    // Validate department UUIDs and resolve names in a single query
    $cleanDeptIds = [];
    foreach ($rawDeptIds as $raw) {
        if (!is_string($raw)) {
            continue;
        }
        $id = strtolower(trim($raw));
        if (!unitik_is_uuid($id)) {
            unitik_json(400, ['ok' => false, 'error' => 'Invalid department id supplied.']);
        }
        if (!in_array($id, $cleanDeptIds, true)) {
            $cleanDeptIds[] = $id;
        }
    }

    $deptNames = [];
    if (count($cleanDeptIds) > 0) {
        $placeholders = implode(',', array_fill(0, count($cleanDeptIds), '?'));
        $dnStmt = $pdo->prepare(
            "SELECT id, name FROM committee_departments WHERE committee_id = ? AND id IN ({$placeholders}) ORDER BY name ASC"
        );
        $dnStmt->execute(array_merge([$committeeId], $cleanDeptIds));
        $foundIds = [];
        foreach ($dnStmt->fetchAll() as $dnRow) {
            if (is_array($dnRow) && isset($dnRow['id'], $dnRow['name'])) {
                $foundIds[] = strtolower((string) $dnRow['id']);
                $deptNames[] = (string) $dnRow['name'];
            }
        }
        if (count($foundIds) !== count($cleanDeptIds)) {
            unitik_json(400, ['ok' => false, 'error' => 'One or more selected departments do not belong to this committee.']);
        }
    }

    $perm = unitik_validate_invite_permission($actor, $rank, $cleanDeptIds);
    if (!$perm['ok']) {
        unitik_json(403, ['ok' => false, 'error' => $perm['error'] ?? 'Not permitted to add this member.']);
    }

    // Enforce 1-to-1 VCP ownership per department (another active VCP cannot claim an already-assigned dept)
    if ($rank === 'vcp' && count($cleanDeptIds) > 0) {
        $vcpPlaceholders = implode(',', array_fill(0, count($cleanDeptIds), '?'));
        $vcpConflictStmt = $pdo->prepare(
            "SELECT cd.name AS dept_name, s.full_name AS vcp_name
             FROM committee_member_departments cmd
             JOIN committee_members cm ON cm.id = cmd.member_id
             JOIN students s ON s.id = cm.student_id
             JOIN committee_departments cd ON cd.id = cmd.department_id
             WHERE cm.committee_id = ?
               AND cm.rank = 'vcp'
               AND cm.status = 'active'
               AND lower(s.email) <> ?
               AND cmd.department_id IN ({$vcpPlaceholders})
             ORDER BY cd.name ASC"
        );
        $vcpConflictStmt->execute(array_merge([$committeeId, $email], $cleanDeptIds));
        $conflicts = $vcpConflictStmt->fetchAll();
        if (count($conflicts) > 0) {
            $labels = [];
            foreach ($conflicts as $cRow) {
                if (is_array($cRow) && isset($cRow['dept_name'], $cRow['vcp_name'])) {
                    $labels[] = $cRow['dept_name'] . ' (' . $cRow['vcp_name'] . ')';
                }
            }
            unitik_json(409, [
                'ok' => false,
                'error' => 'Already assigned to another VCP: ' . implode(', ', $labels) . '.',
            ]);
        }
    }

    // Single query to verify organizer collision + active committee metadata
    $checkStmt = $pdo->prepare(
        "SELECT c.name, c.academic_year, c.status,
                EXISTS(SELECT 1 FROM organizers o WHERE lower(o.email) = :email) AS is_organizer_email
         FROM committees c
         WHERE c.id = :id
         LIMIT 1"
    );
    $checkStmt->execute([
        'email' => $email,
        'id' => $committeeId,
    ]);
    $checkRow = $checkStmt->fetch();
    if ($checkRow === false || (string) $checkRow['status'] !== 'active') {
        unitik_json(404, ['ok' => false, 'error' => 'Active committee not found.']);
    }
    if (unitik_to_bool($checkRow['is_organizer_email'] ?? false)) {
        unitik_json(409, [
            'ok' => false,
            'error' => 'That email belongs to a Teacher-in-Charge account. Use a student email instead.',
        ]);
    }

    $normalizedTitle = $positionTitle !== '' ? $positionTitle : null;
    $rollOrNull = $rawRoll !== '' ? $rawRoll : null;

    $pdo->beginTransaction();

    $sStmt = $pdo->prepare(
        'SELECT id, full_name, roll_number, must_change_password
         FROM students
         WHERE lower(email) = :email
         LIMIT 1
         FOR UPDATE'
    );
    $sStmt->execute(['email' => $email]);
    $existingStudent = $sStmt->fetch();

    if ($rollOrNull !== null) {
        $dupRoll = $pdo->prepare(
            'SELECT id FROM students WHERE upper(roll_number) = :roll AND lower(email) <> :email LIMIT 1'
        );
        $dupRoll->execute([
            'roll' => $rollOrNull,
            'email' => $email,
        ]);
        if ($dupRoll->fetch() !== false) {
            $pdo->rollBack();
            unitik_json(409, ['ok' => false, 'error' => 'That roll number is already registered to another student.']);
        }
    }

    $studentId = '';
    $resolvedName = $fullName;
    $accountCreated = false;
    $tempPassword = null;

    if ($existingStudent === false) {
        $tempPassword = unitik_generate_temp_password($fullName, $email);
        $insStudent = $pdo->prepare(
            'INSERT INTO students (
                id, full_name, email, roll_number, password_hash, is_verified, must_change_password, created_at
             )
             VALUES (
                gen_random_uuid(), :full_name, :email, :roll_number, :password_hash, TRUE, TRUE, CURRENT_TIMESTAMP
             )
             RETURNING id'
        );
        $insStudent->execute([
            'full_name' => $fullName,
            'email' => $email,
            'roll_number' => $rollOrNull,
            'password_hash' => password_hash($tempPassword, PASSWORD_BCRYPT, ['cost' => 10]),
        ]);
        $createdRow = $insStudent->fetch();
        if (!is_array($createdRow) || !isset($createdRow['id'])) {
            $pdo->rollBack();
            unitik_json(500, ['ok' => false, 'error' => 'Pre-seeded student account could not be created.']);
        }
        $studentId = (string) $createdRow['id'];
        $accountCreated = true;
    } else {
        $studentId = (string) $existingStudent['id'];
        $resolvedName = (string) $existingStudent['full_name'];
        $stillPendingOnboarding = unitik_to_bool($existingStudent['must_change_password'] ?? false);

        if ($stillPendingOnboarding) {
            $tempPassword = unitik_generate_temp_password($resolvedName, $email);
            $updStudent = $pdo->prepare(
                'UPDATE students
                 SET password_hash = :password_hash,
                     roll_number = COALESCE(roll_number, :roll_number),
                     is_verified = TRUE
                 WHERE id = :id'
            );
            $updStudent->execute([
                'password_hash' => password_hash($tempPassword, PASSWORD_BCRYPT, ['cost' => 10]),
                'roll_number' => $rollOrNull,
                'id' => $studentId,
            ]);
        } elseif ($rollOrNull !== null && ($existingStudent['roll_number'] === null || $existingStudent['roll_number'] === '')) {
            $updRoll = $pdo->prepare('UPDATE students SET roll_number = :roll_number WHERE id = :id');
            $updRoll->execute([
                'roll_number' => $rollOrNull,
                'id' => $studentId,
            ]);
        }
    }

    $mCheck = $pdo->prepare(
        'SELECT id FROM committee_members WHERE committee_id = :committee_id AND student_id = :student_id LIMIT 1 FOR UPDATE'
    );
    $mCheck->execute([
        'committee_id' => $committeeId,
        'student_id' => $studentId,
    ]);
    $existingMember = $mCheck->fetch();

    $memberId = '';
    if (is_array($existingMember) && isset($existingMember['id'])) {
        $memberId = (string) $existingMember['id'];
        $updMem = $pdo->prepare(
            "UPDATE committee_members
             SET rank = :rank,
                 position_title = :position_title,
                 status = 'active',
                 joined_at = CASE WHEN status = 'active' THEN joined_at ELSE CURRENT_TIMESTAMP END
             WHERE id = :id"
        );
        $updMem->execute([
            'rank' => $rank,
            'position_title' => $normalizedTitle,
            'id' => $memberId,
        ]);

        $delDepts = $pdo->prepare('DELETE FROM committee_member_departments WHERE member_id = :member_id');
        $delDepts->execute(['member_id' => $memberId]);
    } else {
        $insMem = $pdo->prepare(
            "INSERT INTO committee_members (id, committee_id, student_id, rank, position_title, status, joined_at)
             VALUES (gen_random_uuid(), :committee_id, :student_id, :rank, :position_title, 'active', CURRENT_TIMESTAMP)
             RETURNING id"
        );
        $insMem->execute([
            'committee_id' => $committeeId,
            'student_id' => $studentId,
            'rank' => $rank,
            'position_title' => $normalizedTitle,
        ]);
        $memRow = $insMem->fetch();
        if (!is_array($memRow) || !isset($memRow['id'])) {
            $pdo->rollBack();
            unitik_json(500, ['ok' => false, 'error' => 'Committee membership could not be saved.']);
        }
        $memberId = (string) $memRow['id'];
    }

    // Batched multi-row insert for all assigned departments
    if (count($cleanDeptIds) > 0) {
        $tuples = [];
        $params = [];
        foreach ($cleanDeptIds as $deptId) {
            $tuples[] = '(?, ?)';
            $params[] = $memberId;
            $params[] = $deptId;
        }
        $insMd = $pdo->prepare(
            'INSERT INTO committee_member_departments (member_id, department_id) VALUES ' . implode(', ', $tuples)
        );
        $insMd->execute($params);
    }

    $pdo->commit();

    $loginUrl = unitik_app_url() . '/login?email=' . rawurlencode($email);
    $emailSent = false;
    if (unitik_smtp_configured()) {
        $mailResult = unitik_send_committee_invite_email(
            $email,
            (string) $checkRow['name'],
            (string) $checkRow['academic_year'],
            $rank,
            $normalizedTitle,
            $deptNames,
            $user['full_name'],
            $loginUrl,
            $tempPassword
        );
        $emailSent = !empty($mailResult['ok']);
    }

    unitik_json(201, [
        'ok' => true,
        'account_created' => $accountCreated,
        'temp_password' => $tempPassword,
        'member_name' => $resolvedName,
        'member_email' => $email,
        'role_label' => unitik_committee_rank_label($rank, $normalizedTitle),
        'department_names' => $deptNames,
        'login_url' => $loginUrl,
        'email_sent' => $emailSent,
        'committee' => unitik_hydrate_committee($pdo, $committeeId, $user, $actor),
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Member could not be added to the committee.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}