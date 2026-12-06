<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
    ? strtolower(trim($body['committee_id']))
    : '';
$email = isset($body['email']) && is_string($body['email'])
    ? strtolower(trim($body['email']))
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
if ($email === '' || strlen($email) > 255 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid invitee email is required.']);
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

    $validDeptIds = unitik_verify_committee_departments($pdo, $committeeId, $rawDeptIds);
    $perm = unitik_validate_invite_permission($actor, $rank, $validDeptIds);
    if (!$perm['ok']) {
        unitik_json(403, ['ok' => false, 'error' => $perm['error'] ?? 'Not permitted to send this invite.']);
    }

    // Prevent email collision with an Organizer/Teacher account
    $orgCheck = $pdo->prepare('SELECT id FROM organizers WHERE lower(email) = :email LIMIT 1');
    $orgCheck->execute(['email' => $email]);
    if ($orgCheck->fetch() !== false) {
        unitik_json(409, [
            'ok' => false,
            'error' => 'That email belongs to a Teacher-in-Charge account. Invite a student email instead.',
        ]);
    }

    $cStmt = $pdo->prepare('SELECT name, academic_year, status FROM committees WHERE id = :id LIMIT 1');
    $cStmt->execute(['id' => $committeeId]);
    $committeeRow = $cStmt->fetch();
    if ($committeeRow === false || (string) $committeeRow['status'] !== 'active') {
        unitik_json(404, ['ok' => false, 'error' => 'Active committee not found.']);
    }

    $deptNames = [];
    if (count($validDeptIds) > 0) {
        $placeholders = implode(',', array_fill(0, count($validDeptIds), '?'));
        $dnStmt = $pdo->prepare(
            "SELECT name FROM committee_departments WHERE committee_id = ? AND id IN ({$placeholders}) ORDER BY name ASC"
        );
        $dnStmt->execute(array_merge([$committeeId], $validDeptIds));
        foreach ($dnStmt->fetchAll() as $dnRow) {
            if (is_array($dnRow) && isset($dnRow['name'])) {
                $deptNames[] = (string) $dnRow['name'];
            }
        }
    }

    $rawToken = bin2hex(random_bytes(24));
    $tokenHash = unitik_hash_invite_token($rawToken);
    $normalizedTitle = $positionTitle !== '' ? $positionTitle : null;

    $pdo->beginTransaction();

    // Revoke any earlier pending invite for the same email in this committee
    $revokeOld = $pdo->prepare(
        'UPDATE committee_invites
         SET revoked_at = CURRENT_TIMESTAMP
         WHERE committee_id = :committee_id
           AND lower(email) = :email
           AND accepted_at IS NULL
           AND revoked_at IS NULL'
    );
    $revokeOld->execute([
        'committee_id' => $committeeId,
        'email' => $email,
    ]);

    $ins = $pdo->prepare(
        "INSERT INTO committee_invites (
            id, committee_id, email, rank, position_title, department_ids,
            token_hash, invited_by_kind, invited_by_id, expires_at
         )
         VALUES (
            gen_random_uuid(), :committee_id, :email, :rank, :position_title, CAST(:department_ids AS jsonb),
            :token_hash, :invited_by_kind, :invited_by_id,
            CURRENT_TIMESTAMP + INTERVAL '" . UNITIK_INVITE_TTL_DAYS . " days'
         )
         RETURNING id"
    );
    $ins->execute([
        'committee_id' => $committeeId,
        'email' => $email,
        'rank' => $rank,
        'position_title' => $normalizedTitle,
        'department_ids' => json_encode(array_values($validDeptIds)),
        'token_hash' => $tokenHash,
        'invited_by_kind' => $actor['kind'],
        'invited_by_id' => $user['id'],
    ]);

    $pdo->commit();

    $mailResult = unitik_send_committee_invite_email(
        $email,
        (string) $committeeRow['name'],
        (string) $committeeRow['academic_year'],
        $rank,
        $normalizedTitle,
        $deptNames,
        $user['full_name'],
        $rawToken
    );

    $inviteUrl = rtrim(unitik_env('UNITIK_APP_URL', 'http://localhost:3000'), '/')
        . '/invite?token=' . rawurlencode($rawToken);

    unitik_json(201, [
        'ok' => true,
        'email_sent' => $mailResult['ok'],
        'email_error' => $mailResult['error'],
        'invite_url' => $inviteUrl,
        'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Invitation could not be created.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}