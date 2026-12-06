<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$inviteId = isset($body['invite_id']) && is_string($body['invite_id'])
    ? strtolower(trim($body['invite_id']))
    : '';
$action = isset($body['action']) && is_string($body['action'])
    ? strtolower(trim($body['action']))
    : '';

if (!unitik_is_uuid($inviteId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid invite_id is required.']);
}
if ($action !== 'revoke' && $action !== 'resend') {
    unitik_json(400, ['ok' => false, 'error' => 'Action must be revoke or resend.']);
}

try {
    $user = unitik_require_user();
    $pdo = db();

    $stmt = $pdo->prepare(
        'SELECT ci.id, ci.committee_id, ci.email, ci.rank, ci.position_title,
                ci.department_ids, ci.accepted_at, ci.revoked_at,
                c.name AS committee_name, c.academic_year
         FROM committee_invites ci
         JOIN committees c ON c.id = ci.committee_id
         WHERE ci.id = :id
         LIMIT 1'
    );
    $stmt->execute(['id' => $inviteId]);
    $invite = $stmt->fetch();

    if ($invite === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Invitation not found.']);
    }
    if ($invite['accepted_at'] !== null) {
        unitik_json(409, ['ok' => false, 'error' => 'This invitation has already been accepted.']);
    }
    if ($invite['revoked_at'] !== null) {
        unitik_json(409, ['ok' => false, 'error' => 'This invitation has already been revoked.']);
    }

    $committeeId = (string) $invite['committee_id'];
    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null) {
        unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this committee.']);
    }

    $rawDepts = json_decode((string) ($invite['department_ids'] ?? '[]'), true);
    $deptIds = is_array($rawDepts) ? array_values(array_map('strtolower', array_map('strval', $rawDepts))) : [];

    $perm = unitik_validate_invite_permission($actor, (string) $invite['rank'], $deptIds);
    if (!$perm['ok']) {
        unitik_json(403, ['ok' => false, 'error' => 'You do not have authority over this invitation.']);
    }

    if ($action === 'revoke') {
        $rev = $pdo->prepare('UPDATE committee_invites SET revoked_at = CURRENT_TIMESTAMP WHERE id = :id');
        $rev->execute(['id' => $inviteId]);

        unitik_json(200, [
            'ok' => true,
            'message' => 'Invitation revoked.',
            'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
        ]);
    }

    unitik_rate_limit('committee_invite_resend', 15, 600, $user['id']);

    $rawToken = bin2hex(random_bytes(24));
    $tokenHash = unitik_hash_invite_token($rawToken);

    $upd = $pdo->prepare(
        "UPDATE committee_invites
         SET token_hash = :token_hash,
             expires_at = CURRENT_TIMESTAMP + INTERVAL '" . UNITIK_INVITE_TTL_DAYS . " days'
         WHERE id = :id"
    );
    $upd->execute([
        'token_hash' => $tokenHash,
        'id' => $inviteId,
    ]);

    $deptNames = [];
    if (count($deptIds) > 0) {
        $placeholders = implode(',', array_fill(0, count($deptIds), '?'));
        $dnStmt = $pdo->prepare(
            "SELECT name FROM committee_departments WHERE committee_id = ? AND id IN ({$placeholders}) ORDER BY name ASC"
        );
        $dnStmt->execute(array_merge([$committeeId], $deptIds));
        foreach ($dnStmt->fetchAll() as $dnRow) {
            if (is_array($dnRow) && isset($dnRow['name'])) {
                $deptNames[] = (string) $dnRow['name'];
            }
        }
    }

    $mailResult = unitik_send_committee_invite_email(
        (string) $invite['email'],
        (string) $invite['committee_name'],
        (string) $invite['academic_year'],
        (string) $invite['rank'],
        $invite['position_title'] !== null ? (string) $invite['position_title'] : null,
        $deptNames,
        $user['full_name'],
        $rawToken
    );

    $inviteUrl = rtrim(unitik_env('UNITIK_APP_URL', 'http://localhost:3000'), '/')
        . '/invite?token=' . rawurlencode($rawToken);

    unitik_json(200, [
        'ok' => true,
        'email_sent' => $mailResult['ok'],
        'email_error' => $mailResult['error'],
        'invite_url' => $inviteUrl,
        'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Could not update invitation.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}   