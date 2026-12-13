<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method !== 'GET' && $method !== 'POST') {
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

$body = $method === 'GET' ? unitik_bootstrap(false, false) : unitik_bootstrap(true, true);

function unitik_is_pr_department_name(string $name): bool
{
    return preg_match('/(^|\b)(pr|public\s+relations?)(\b|$)/i', trim($name)) === 1;
}

function unitik_normalize_college_name(string $name): string
{
    $collapsed = preg_replace('/[^a-zA-Z0-9]+/', ' ', $name) ?? $name;
    return strtolower(trim(preg_replace('/\s+/', ' ', $collapsed) ?? $collapsed));
}

/**
 * Authority check: Teacher-in-Charge, Chairperson, Director, PR VCP, or PR Head only.
 * Regular PR members and non-PR department leads are excluded.
 *
 * @param array<string, mixed> $actor
 */
function unitik_actor_can_manage_blacklist(PDO $pdo, array $actor, string $committeeId): bool
{
    if (!empty($actor['must_change_password'])) {
        return false;
    }

    if (!empty($actor['is_owner'])) {
        return true;
    }

    $rank = (string) ($actor['rank'] ?? '');
    if ($rank === 'chairperson' || $rank === 'director') {
        return true;
    }

    if ($rank === 'vcp' || $rank === 'head') {
        $deptIds = $actor['department_ids'] ?? [];
        if (!is_array($deptIds) || count($deptIds) === 0) {
            return false;
        }
        $placeholders = implode(', ', array_fill(0, count($deptIds), '?'));
        $stmt = $pdo->prepare(
            "SELECT name
             FROM committee_departments
             WHERE committee_id = ? AND id IN ({$placeholders})"
        );
        $stmt->execute(array_merge([$committeeId], array_values($deptIds)));
        foreach ($stmt->fetchAll() as $row) {
            if (is_array($row) && isset($row['name']) && unitik_is_pr_department_name((string) $row['name'])) {
                return true;
            }
        }
    }

    return false;
}

/**
 * Fetches committee blacklist entries and active canonical colleges.
 *
 * @return array{blacklist: list<array<string, mixed>>, colleges: list<array<string, mixed>>}
 */
function unitik_fetch_blacklist_bundle(PDO $pdo, string $committeeId): array
{
    $bStmt = $pdo->prepare(
        'SELECT b.id, b.college_id, b.reason, b.blocked_by_name, b.created_at,
                c.name AS college_name, c.short_code, c.city
         FROM committee_college_blacklist b
         JOIN colleges c ON c.id = b.college_id
         WHERE b.committee_id = :committee_id
         ORDER BY b.created_at DESC, c.name ASC'
    );
    $bStmt->execute(['committee_id' => $committeeId]);

    $blacklist = [];
    foreach ($bStmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $blacklist[] = [
            'id' => (string) $row['id'],
            'college_id' => (string) $row['college_id'],
            'college_name' => (string) $row['college_name'],
            'short_code' => $row['short_code'] !== null ? (string) $row['short_code'] : null,
            'city' => (string) ($row['city'] ?? 'Mumbai'),
            'reason' => $row['reason'] !== null ? (string) $row['reason'] : null,
            'blocked_by_name' => (string) $row['blocked_by_name'],
            'created_at' => (string) $row['created_at'],
        ];
    }

    $cStmt = $pdo->query(
        'SELECT id, name, short_code, city
         FROM colleges
         WHERE is_active = TRUE
         ORDER BY name ASC'
    );
    $colleges = [];
    if ($cStmt !== false) {
        foreach ($cStmt as $row) {
            if (!is_array($row)) {
                continue;
            }
            $colleges[] = [
                'id' => (string) $row['id'],
                'name' => (string) $row['name'],
                'short_code' => $row['short_code'] !== null ? (string) $row['short_code'] : null,
                'city' => (string) ($row['city'] ?? 'Mumbai'),
            ];
        }
    }

    return [
        'blacklist' => $blacklist,
        'colleges' => $colleges,
    ];
}

try {
    $user = unitik_require_user();
    $pdo = db();

    if ($method === 'GET') {
        $committeeId = isset($_GET['committee_id']) && is_string($_GET['committee_id'])
            ? strtolower(trim($_GET['committee_id']))
            : '';

        if (!unitik_is_uuid($committeeId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id query parameter is required.']);
        }

        $actor = unitik_committee_actor($pdo, $user, $committeeId);
        if ($actor === null) {
            unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this committee.']);
        }

        $canManage = unitik_actor_can_manage_blacklist($pdo, $actor, $committeeId);
        if (!$canManage && empty($actor['is_admin'])) {
            unitik_json(403, [
                'ok' => false,
                'error' => 'PR Blacklist is restricted to Teacher-in-Charge, Chairperson, Director, PR VCP, and PR Head.',
            ]);
        }

        $bundle = unitik_fetch_blacklist_bundle($pdo, $committeeId);
        unitik_json(200, [
            'ok' => true,
            'can_manage' => $canManage,
            'blacklist' => $bundle['blacklist'],
            'colleges' => $bundle['colleges'],
        ]);
    }

    // POST mutations
    unitik_rate_limit('committee_blacklist', 30, 600, $user['id']);

    $action = isset($body['action']) && is_string($body['action'])
        ? strtolower(trim($body['action']))
        : '';
    $committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
        ? strtolower(trim($body['committee_id']))
        : '';

    if (!unitik_is_uuid($committeeId)) {
        unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id is required.']);
    }

    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null || !unitik_actor_can_manage_blacklist($pdo, $actor, $committeeId)) {
        unitik_json(403, [
            'ok' => false,
            'error' => 'Only Teacher-in-Charge, Chairperson, Director, PR VCP, or PR Head can manage college blacklisting.',
        ]);
    }

    if ($action === 'add') {
        $collegeId = isset($body['college_id']) && is_string($body['college_id'])
            ? strtolower(trim($body['college_id']))
            : '';
        $reason = isset($body['reason']) && is_string($body['reason']) ? trim($body['reason']) : '';

        if (!unitik_is_uuid($collegeId)) {
            unitik_json(400, ['ok' => false, 'error' => 'Select a valid college to blacklist.']);
        }
        if (strlen($reason) > 500) {
            unitik_json(400, ['ok' => false, 'error' => 'Blacklist reason must be 500 characters or fewer.']);
        }

        $cStmt = $pdo->prepare('SELECT id, name FROM colleges WHERE id = :id AND is_active = TRUE LIMIT 1');
        $cStmt->execute(['id' => $collegeId]);
        $college = $cStmt->fetch();
        if ($college === false) {
            unitik_json(404, ['ok' => false, 'error' => 'Selected college was not found.']);
        }

        $upsert = $pdo->prepare(
            'INSERT INTO committee_college_blacklist (
                id, committee_id, college_id, reason, blocked_by_kind, blocked_by_id, blocked_by_name, created_at
             )
             VALUES (
                gen_random_uuid(), :committee_id, :college_id, :reason, :blocked_by_kind, :blocked_by_id, :blocked_by_name, CURRENT_TIMESTAMP
             )
             ON CONFLICT (committee_id, college_id)
             DO UPDATE SET
                reason = EXCLUDED.reason,
                blocked_by_kind = EXCLUDED.blocked_by_kind,
                blocked_by_id = EXCLUDED.blocked_by_id,
                blocked_by_name = EXCLUDED.blocked_by_name,
                created_at = CURRENT_TIMESTAMP'
        );
        $upsert->execute([
            'committee_id' => $committeeId,
            'college_id' => $collegeId,
            'reason' => $reason !== '' ? $reason : null,
            'blocked_by_kind' => $actor['kind'],
            'blocked_by_id' => $user['id'],
            'blocked_by_name' => $user['full_name'],
        ]);

        $bundle = unitik_fetch_blacklist_bundle($pdo, $committeeId);
        unitik_json(201, [
            'ok' => true,
            'message' => (string) $college['name'] . ' added to PR blacklist. Events are now hidden and bookings blocked.',
            'can_manage' => true,
            'blacklist' => $bundle['blacklist'],
            'colleges' => $bundle['colleges'],
        ]);
    }

    if ($action === 'remove') {
        $collegeId = isset($body['college_id']) && is_string($body['college_id'])
            ? strtolower(trim($body['college_id']))
            : '';

        if (!unitik_is_uuid($collegeId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid college_id is required.']);
        }

        $del = $pdo->prepare(
            'DELETE FROM committee_college_blacklist WHERE committee_id = :committee_id AND college_id = :college_id'
        );
        $del->execute([
            'committee_id' => $committeeId,
            'college_id' => $collegeId,
        ]);

        $bundle = unitik_fetch_blacklist_bundle($pdo, $committeeId);
        unitik_json(200, [
            'ok' => true,
            'message' => 'College removed from PR blacklist.',
            'can_manage' => true,
            'blacklist' => $bundle['blacklist'],
            'colleges' => $bundle['colleges'],
        ]);
    }

    if ($action === 'create_college') {
        $name = isset($body['name']) && is_string($body['name']) ? trim($body['name']) : '';
        $shortCode = isset($body['short_code']) && is_string($body['short_code'])
            ? strtoupper(trim($body['short_code']))
            : '';
        $city = isset($body['city']) && is_string($body['city']) && trim($body['city']) !== ''
            ? trim($body['city'])
            : 'Mumbai';

        if ($name === '' || strlen($name) < 3 || strlen($name) > 160) {
            unitik_json(400, ['ok' => false, 'error' => 'College name must be 3–160 characters.']);
        }
        if (strlen($shortCode) > 32) {
            unitik_json(400, ['ok' => false, 'error' => 'Short code must be 32 characters or fewer.']);
        }
        if (strlen($city) > 80) {
            unitik_json(400, ['ok' => false, 'error' => 'City must be 80 characters or fewer.']);
        }

        $normalized = unitik_normalize_college_name($name);
        if ($normalized === '') {
            unitik_json(400, ['ok' => false, 'error' => 'Enter a valid college name.']);
        }

        $ins = $pdo->prepare(
            'INSERT INTO colleges (id, name, short_code, city, normalized_name, is_active)
             VALUES (gen_random_uuid(), :name, :short_code, :city, :normalized_name, TRUE)
             RETURNING id, name, short_code, city'
        );
        try {
            $ins->execute([
                'name' => $name,
                'short_code' => $shortCode !== '' ? $shortCode : null,
                'city' => $city,
                'normalized_name' => $normalized,
            ]);
        } catch (PDOException $e) {
            if ((string) $e->getCode() === '23505') {
                unitik_json(409, ['ok' => false, 'error' => 'That college already exists in the canonical directory.']);
            }
            throw $e;
        }

        $created = $ins->fetch();
        $bundle = unitik_fetch_blacklist_bundle($pdo, $committeeId);
        unitik_json(201, [
            'ok' => true,
            'message' => 'Added "' . $name . '" to the canonical college directory.',
            'college' => is_array($created) ? [
                'id' => (string) $created['id'],
                'name' => (string) $created['name'],
                'short_code' => $created['short_code'] !== null ? (string) $created['short_code'] : null,
                'city' => (string) ($created['city'] ?? 'Mumbai'),
            ] : null,
            'can_manage' => true,
            'blacklist' => $bundle['blacklist'],
            'colleges' => $bundle['colleges'],
        ]);
    }

    unitik_json(400, ['ok' => false, 'error' => 'Unsupported blacklist action.']);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Blacklist request could not be processed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}