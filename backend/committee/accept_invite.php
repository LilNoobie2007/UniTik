<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if ($method !== 'GET' && $method !== 'POST' && $method !== 'OPTIONS') {
    header('Allow: GET, POST');
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

$body = unitik_bootstrap($method === 'POST', $method === 'POST');

/**
 * Loads an invite by raw token and validates its active state.
 *
 * @return array<string, mixed>
 */
function unitik_load_valid_invite(PDO $pdo, string $rawToken, bool $forUpdate = false): array
{
    $clean = trim($rawToken);
    if (preg_match('/^[0-9a-f]{32,128}$/i', $clean) !== 1) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid invitation token format.']);
    }

    $lockSql = $forUpdate ? ' FOR UPDATE OF ci' : '';
    $stmt = $pdo->prepare(
        'SELECT ci.id, ci.committee_id, ci.email, ci.rank, ci.position_title,
                ci.department_ids, ci.invited_by_kind, ci.invited_by_id,
                ci.expires_at, ci.accepted_at, ci.revoked_at,
                c.name AS committee_name, c.academic_year, c.status AS committee_status
         FROM committee_invites ci
         JOIN committees c ON c.id = ci.committee_id
         WHERE ci.token_hash = :token_hash
         LIMIT 1' . $lockSql
    );
    $stmt->execute(['token_hash' => unitik_hash_invite_token($clean)]);
    $invite = $stmt->fetch();

    if ($invite === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Invitation link is invalid.']);
    }
    if ((string) $invite['committee_status'] !== 'active') {
        unitik_json(410, ['ok' => false, 'error' => 'This committee is no longer active.']);
    }
    if ($invite['revoked_at'] !== null) {
        unitik_json(410, ['ok' => false, 'error' => 'This invitation has been revoked.']);
    }
    if ($invite['accepted_at'] !== null) {
        unitik_json(410, ['ok' => false, 'error' => 'This invitation has already been used.']);
    }

    $expiresTs = strtotime((string) $invite['expires_at']);
    if ($expiresTs === false || $expiresTs < time()) {
        unitik_json(410, ['ok' => false, 'error' => 'This invitation link has expired. Ask your committee lead to resend it.']);
    }

    return $invite;
}

/**
 * @param list<string> $deptIds
 * @return list<array{id: string, name: string}>
 */
function unitik_resolve_invite_departments(PDO $pdo, string $committeeId, array $deptIds): array
{
    if (count($deptIds) === 0) {
        return [];
    }

    $placeholders = implode(',', array_fill(0, count($deptIds), '?'));
    $stmt = $pdo->prepare(
        "SELECT id, name FROM committee_departments WHERE committee_id = ? AND id IN ({$placeholders}) ORDER BY name ASC"
    );
    $stmt->execute(array_merge([$committeeId], $deptIds));

    $out = [];
    foreach ($stmt->fetchAll() as $row) {
        if (is_array($row)) {
            $out[] = [
                'id' => (string) $row['id'],
                'name' => (string) $row['name'],
            ];
        }
    }

    return $out;
}

$pdo = null;

try {
    $pdo = db();
    $sessionUser = unitik_session_user();

    if ($method === 'GET') {
        unitik_rate_limit('invite_preview_ip', 40, 300);

        $rawToken = isset($_GET['token']) && is_string($_GET['token']) ? $_GET['token'] : '';
        $invite = unitik_load_valid_invite($pdo, $rawToken, false);

        $inviteEmail = strtolower((string) $invite['email']);
        $committeeId = (string) $invite['committee_id'];
        $rawDepts = json_decode((string) ($invite['department_ids'] ?? '[]'), true);
        $deptIds = is_array($rawDepts) ? array_values(array_map('strtolower', array_map('strval', $rawDepts))) : [];
        $departments = unitik_resolve_invite_departments($pdo, $committeeId, $deptIds);

        $stuStmt = $pdo->prepare(
            'SELECT id, full_name, roll_number FROM students WHERE lower(email) = :email LIMIT 1'
        );
        $stuStmt->execute(['email' => $inviteEmail]);
        $existingStudent = $stuStmt->fetch();
        $accountExists = is_array($existingStudent);

        $existingRank = null;
        if ($accountExists) {
            $memStmt = $pdo->prepare(
                "SELECT rank FROM committee_members
                 WHERE committee_id = :committee_id AND student_id = :student_id AND status = 'active'
                 LIMIT 1"
            );
            $memStmt->execute([
                'committee_id' => $committeeId,
                'student_id' => $existingStudent['id'],
            ]);
            $memRow = $memStmt->fetch();
            if (is_array($memRow) && isset($memRow['rank'])) {
                $existingRank = (string) $memRow['rank'];
            }
        }

        $sessionMatches = is_array($sessionUser)
            && $sessionUser['role'] === 'student'
            && strtolower($sessionUser['email']) === $inviteEmail;

        unitik_json(200, [
            'ok' => true,
            'invite' => [
                'committee_id' => $committeeId,
                'committee_name' => (string) $invite['committee_name'],
                'academic_year' => (string) $invite['academic_year'],
                'email' => $inviteEmail,
                'rank' => (string) $invite['rank'],
                'position_title' => $invite['position_title'] !== null ? (string) $invite['position_title'] : null,
                'display_role' => unitik_committee_rank_label(
                    (string) $invite['rank'],
                    $invite['position_title'] !== null ? (string) $invite['position_title'] : null
                ),
                'departments' => $departments,
                'expires_at' => (string) $invite['expires_at'],
                'account_exists' => $accountExists,
                'existing_name' => $accountExists ? (string) $existingStudent['full_name'] : null,
                'existing_roll_number' => $accountExists && $existingStudent['roll_number'] !== null
                    ? (string) $existingStudent['roll_number']
                    : null,
                'existing_rank' => $existingRank,
                'session_matches' => $sessionMatches,
                'signed_in_email' => is_array($sessionUser) ? $sessionUser['email'] : null,
            ],
        ]);
    }

    // POST: Accept invitation (auto-register new student or attach/promote existing student)
    unitik_rate_limit('invite_accept_ip', 15, 900);

    $rawToken = isset($body['token']) && is_string($body['token']) ? $body['token'] : '';
    $password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';
    $fullName = isset($body['full_name']) && is_string($body['full_name']) ? trim($body['full_name']) : '';
    $rollNumber = isset($body['roll_number']) && is_string($body['roll_number'])
        ? strtoupper(trim($body['roll_number']))
        : '';

    $pdo->beginTransaction();

    $invite = unitik_load_valid_invite($pdo, $rawToken, true);
    $inviteEmail = strtolower((string) $invite['email']);
    $committeeId = (string) $invite['committee_id'];

    $rawDepts = json_decode((string) ($invite['department_ids'] ?? '[]'), true);
    $deptIds = is_array($rawDepts) ? array_values(array_map('strtolower', array_map('strval', $rawDepts))) : [];
    $validDeptIds = unitik_verify_committee_departments($pdo, $committeeId, $deptIds);

    $stuStmt = $pdo->prepare(
        'SELECT id, full_name, email, password_hash, roll_number, is_verified,
                account_status, last_password_change_at, created_at
         FROM students
         WHERE lower(email) = :email
         LIMIT 1
         FOR UPDATE'
    );
    $stuStmt->execute(['email' => $inviteEmail]);
    $existingStudent = $stuStmt->fetch();

    $studentRow = null;
    if (is_array($existingStudent)) {
        $status = strtolower((string) ($existingStudent['account_status'] ?? ''));
        if (in_array($status, ['locked', 'suspended', 'disabled'], true)) {
            $pdo->rollBack();
            unitik_json(403, ['ok' => false, 'error' => 'This student account is not active.']);
        }

        $sessionMatches = is_array($sessionUser)
            && $sessionUser['role'] === 'student'
            && strtolower($sessionUser['id']) === strtolower((string) $existingStudent['id']);

        if (!$sessionMatches) {
            if ($password === '' || !password_verify($password, (string) $existingStudent['password_hash'])) {
                $pdo->rollBack();
                unitik_json(401, [
                    'ok' => false,
                    'error' => 'Enter your existing UniTik account password to accept this invitation.',
                ]);
            }
        }

        // Fill roll_number if legacy account lacks one, and mark email verified via invite link
        $nextRoll = $existingStudent['roll_number'];
        if (($nextRoll === null || trim((string) $nextRoll) === '') && $rollNumber !== '') {
            if (preg_match('/^[A-Z0-9][A-Z0-9\/_-]{1,49}$/', $rollNumber) !== 1) {
                $pdo->rollBack();
                unitik_json(400, ['ok' => false, 'error' => 'Enter a valid campus roll number (2–50 letters/numbers).']);
            }
            $nextRoll = $rollNumber;
        }

        $updStu = $pdo->prepare(
            'UPDATE students
             SET is_verified = TRUE,
                 roll_number = :roll_number,
                 last_login_at = CURRENT_TIMESTAMP,
                 failed_login_attempts = 0,
                 locked_until = NULL
             WHERE id = :id
             RETURNING id, full_name, email, roll_number, is_verified, last_password_change_at, created_at'
        );
        $updStu->execute([
            'roll_number' => $nextRoll,
            'id' => $existingStudent['id'],
        ]);
        $studentRow = $updStu->fetch();
    } else {
        $nameLen = function_exists('mb_strlen') ? mb_strlen($fullName) : strlen($fullName);
        if ($fullName === '' || $nameLen > 100) {
            $pdo->rollBack();
            unitik_json(400, ['ok' => false, 'error' => 'Full name must be 1–100 characters.']);
        }
        if ($rollNumber === '' || strlen($rollNumber) < 2 || strlen($rollNumber) > 50
            || preg_match('/^[A-Z0-9][A-Z0-9\/_-]{1,49}$/', $rollNumber) !== 1) {
            $pdo->rollBack();
            unitik_json(400, ['ok' => false, 'error' => 'A valid campus roll number is required (2–50 letters/numbers).']);
        }
        if (strlen($password) < 8 || strlen($password) > 72) {
            $pdo->rollBack();
            unitik_json(400, ['ok' => false, 'error' => 'Password must be 8–72 characters.']);
        }

        $insStu = $pdo->prepare(
            'INSERT INTO students (id, full_name, email, password_hash, roll_number, is_verified, last_login_at)
             VALUES (gen_random_uuid(), :full_name, :email, :password_hash, :roll_number, TRUE, CURRENT_TIMESTAMP)
             RETURNING id, full_name, email, roll_number, is_verified, last_password_change_at, created_at'
        );
        $insStu->execute([
            'full_name' => $fullName,
            'email' => $inviteEmail,
            'password_hash' => password_hash($password, PASSWORD_DEFAULT),
            'roll_number' => $rollNumber,
        ]);
        $studentRow = $insStu->fetch();
    }

    if (!is_array($studentRow)) {
        $pdo->rollBack();
        unitik_json(500, ['ok' => false, 'error' => 'Could not finalize student account.']);
    }

    $studentId = (string) $studentRow['id'];

    // Check whether this is an upgrade/promotion on an existing active membership
    $prevStmt = $pdo->prepare(
        "SELECT id FROM committee_members
         WHERE committee_id = :committee_id AND student_id = :student_id AND status = 'active'
         LIMIT 1"
    );
    $prevStmt->execute([
        'committee_id' => $committeeId,
        'student_id' => $studentId,
    ]);
    $promoted = $prevStmt->fetch() !== false;

    $upsertMember = $pdo->prepare(
        "INSERT INTO committee_members (
            id, committee_id, student_id, rank, position_title,
            invited_by_kind, invited_by_id, status, joined_at
         )
         VALUES (
            gen_random_uuid(), :committee_id, :student_id, :rank, :position_title,
            :invited_by_kind, :invited_by_id, 'active', CURRENT_TIMESTAMP
         )
         ON CONFLICT (committee_id, student_id)
         DO UPDATE SET
            rank = EXCLUDED.rank,
            position_title = EXCLUDED.position_title,
            invited_by_kind = EXCLUDED.invited_by_kind,
            invited_by_id = EXCLUDED.invited_by_id,
            status = 'active'
         RETURNING id"
    );
    $upsertMember->execute([
        'committee_id' => $committeeId,
        'student_id' => $studentId,
        'rank' => (string) $invite['rank'],
        'position_title' => $invite['position_title'],
        'invited_by_kind' => (string) $invite['invited_by_kind'],
        'invited_by_id' => (string) $invite['invited_by_id'],
    ]);
    $memberRow = $upsertMember->fetch();
    if (!is_array($memberRow) || !isset($memberRow['id'])) {
        $pdo->rollBack();
        unitik_json(500, ['ok' => false, 'error' => 'Could not assign committee role.']);
    }

    $memberId = (string) $memberRow['id'];

    // Sync assigned departments cleanly
    $clearDepts = $pdo->prepare('DELETE FROM committee_member_departments WHERE member_id = :member_id');
    $clearDepts->execute(['member_id' => $memberId]);

    if (count($validDeptIds) > 0) {
        $insDept = $pdo->prepare(
            'INSERT INTO committee_member_departments (member_id, department_id)
             VALUES (:member_id, :department_id)
             ON CONFLICT DO NOTHING'
        );
        foreach ($validDeptIds as $deptId) {
            $insDept->execute([
                'member_id' => $memberId,
                'department_id' => $deptId,
            ]);
        }
    }

    $consume = $pdo->prepare('UPDATE committee_invites SET accepted_at = CURRENT_TIMESTAMP WHERE id = :id');
    $consume->execute(['id' => $invite['id']]);

    $pdo->commit();

    $studentRow['role'] = 'student';
    unitik_establish_session($studentId, 'student');

    unitik_json(200, [
        'ok' => true,
        'promoted' => $promoted,
        'committee_id' => $committeeId,
        'user' => unitik_user_payload($studentRow),
        'csrf_token' => unitik_csrf_token(),
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Invitation could not be processed.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}