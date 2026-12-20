<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$body = unitik_bootstrap($method === 'POST', $method === 'POST');

if ($method !== 'GET' && $method !== 'POST') {
    header('Allow: GET, POST');
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

try {
    $user = unitik_require_planner();
    $pdo = db();

    if ($method === 'POST') {
        $ticketId = isset($body['ticket_id']) && is_string($body['ticket_id'])
            ? strtolower(trim($body['ticket_id']))
            : '';
        if (!unitik_is_uuid($ticketId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid ticket_id is required.']);
        }

        $action = isset($body['action']) && is_string($body['action'])
            ? strtolower(trim($body['action']))
            : 'mark_reviewed';
        if ($action !== 'mark_reviewed' && $action !== 'reopen') {
            unitik_json(400, ['ok' => false, 'error' => 'Action must be mark_reviewed or reopen.']);
        }

        $chkStmt = $pdo->prepare(
            'SELECT t.id, e.organizer_id
             FROM tickets t
             JOIN events e ON e.id = t.event_id
             WHERE t.id = :id
             LIMIT 1'
        );
        $chkStmt->execute(['id' => $ticketId]);
        $ticketRow = $chkStmt->fetch();
        if (!is_array($ticketRow)) {
            unitik_json(404, ['ok' => false, 'error' => 'Ticket not found.']);
        }

        if (!unitik_can_manage_event($user, (string) ($ticketRow['organizer_id'] ?? ''))) {
            unitik_json(403, ['ok' => false, 'error' => 'You can only review fraud flags for your own events.']);
        }

        if ($action === 'mark_reviewed') {
            $upd = $pdo->prepare(
                'UPDATE tickets
                 SET risk_reviewed_at = CURRENT_TIMESTAMP,
                     risk_reviewed_by = :reviewer_id
                 WHERE id = :id
                 RETURNING risk_reviewed_at'
            );
            $upd->execute([
                'reviewer_id' => $user['id'],
                'id' => $ticketId,
            ]);
            $reviewedAt = $upd->fetch()['risk_reviewed_at'] ?? gmdate('c');
            unitik_json(200, [
                'ok' => true,
                'ticket_id' => $ticketId,
                'risk_reviewed_at' => (string) $reviewedAt,
                'risk_reviewed_by_name' => $user['full_name'],
            ]);
        }

        $reopen = $pdo->prepare(
            'UPDATE tickets
             SET risk_reviewed_at = NULL,
                 risk_reviewed_by = NULL
             WHERE id = :id'
        );
        $reopen->execute(['id' => $ticketId]);
        unitik_json(200, [
            'ok' => true,
            'ticket_id' => $ticketId,
            'risk_reviewed_at' => null,
            'risk_reviewed_by_name' => null,
        ]);
    }

    // GET: Fetch fraud risk overview, device/IP clusters, and flagged bookings
    $selectedEventId = isset($_GET['event_id']) && is_string($_GET['event_id']) && trim($_GET['event_id']) !== ''
        ? strtolower(trim($_GET['event_id']))
        : null;
    if ($selectedEventId !== null && !unitik_is_uuid($selectedEventId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid event_id parameter.']);
    }

    $minLevel = isset($_GET['min_level']) && is_string($_GET['min_level'])
        ? strtolower(trim($_GET['min_level']))
        : 'medium';
    if (!in_array($minLevel, ['all', 'medium', 'high'], true)) {
        $minLevel = 'medium';
    }

    $onlyUnreviewed = isset($_GET['only_unreviewed'])
        && in_array(strtolower(trim((string) $_GET['only_unreviewed'])), ['1', 'true', 'yes'], true);

    $scopeWhere = [];
    $scopeParams = [];
    if ($user['role'] !== 'admin') {
        $scopeWhere[] = 'e.organizer_id = ?';
        $scopeParams[] = $user['id'];
    }
    if ($selectedEventId !== null) {
        $scopeWhere[] = '(t.event_id = ? OR EXISTS (SELECT 1 FROM ticket_entitlements te WHERE te.ticket_id = t.id AND te.event_id = ?))';
        $scopeParams[] = $selectedEventId;
        $scopeParams[] = $selectedEventId;
    }

    $baseWhereSql = count($scopeWhere) > 0 ? 'WHERE ' . implode(' AND ', $scopeWhere) : '';

    // Summary counters across scope
    $sumStmt = $pdo->prepare(
        "SELECT
            COUNT(*) AS total_tickets,
            SUM(CASE WHEN t.fraud_risk_score >= 0.70 THEN 1 ELSE 0 END) AS high_risk,
            SUM(CASE WHEN t.fraud_risk_score >= 0.35 AND t.fraud_risk_score < 0.70 THEN 1 ELSE 0 END) AS medium_risk,
            SUM(CASE WHEN t.fraud_risk_score >= 0.35 AND t.risk_reviewed_at IS NULL THEN 1 ELSE 0 END) AS unreviewed_flagged,
            COALESCE(MAX(t.fraud_risk_score), 0.00) AS max_score
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         {$baseWhereSql}"
    );
    $sumStmt->execute($scopeParams);
    $sumRow = $sumStmt->fetch() ?: [];

    // Shared device fingerprint clusters (>= 2 distinct students)
    $devWhere = array_merge($scopeWhere, ['t.device_fingerprint IS NOT NULL']);
    $devStmt = $pdo->prepare(
        "SELECT
            t.device_fingerprint,
            COUNT(DISTINCT COALESCE(t.student_id, t.user_id)) AS account_count,
            COUNT(*) AS ticket_count,
            MAX(t.booking_device) AS sample_device,
            MAX(t.fraud_risk_score) AS max_score,
            MAX(t.issued_at) AS last_seen_at
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         WHERE " . implode(' AND ', $devWhere) . "
         GROUP BY t.device_fingerprint
         HAVING COUNT(DISTINCT COALESCE(t.student_id, t.user_id)) >= 2
         ORDER BY account_count DESC, max_score DESC
         LIMIT 10"
    );
    $devStmt->execute($scopeParams);

    $deviceClusters = [];
    foreach ($devStmt->fetchAll() as $dr) {
        if (!is_array($dr)) {
            continue;
        }
        $fp = (string) $dr['device_fingerprint'];
        $deviceClusters[] = [
            'fingerprint_prefix' => substr($fp, 0, 12),
            'account_count' => (int) $dr['account_count'],
            'ticket_count' => (int) $dr['ticket_count'],
            'sample_device' => isset($dr['sample_device']) && $dr['sample_device'] !== null ? (string) $dr['sample_device'] : 'Unknown Device',
            'max_score' => round((float) $dr['max_score'], 2),
            'last_seen_at' => (string) ($dr['last_seen_at'] ?? ''),
        ];
    }

    // Filtered ticket rows
    $listWhere = $scopeWhere;
    $listParams = $scopeParams;
    if ($minLevel === 'high') {
        $listWhere[] = 't.fraud_risk_score >= 0.70';
    } elseif ($minLevel === 'medium') {
        $listWhere[] = 't.fraud_risk_score >= 0.35';
    }
    if ($onlyUnreviewed) {
        $listWhere[] = 't.risk_reviewed_at IS NULL';
    }

    $listWhereSql = count($listWhere) > 0 ? 'WHERE ' . implode(' AND ', $listWhere) : '';

    $rowsStmt = $pdo->prepare(
        "SELECT
            t.id AS ticket_id,
            UPPER(t.ticket_hash) AS ticket_code,
            t.event_id,
            e.title AS event_title,
            t.booking_device,
            t.device_fingerprint,
            t.booking_ip,
            COALESCE(t.fraud_risk_score, 0.00) AS fraud_risk_score,
            COALESCE(t.fraud_flags, '[]'::jsonb) AS fraud_flags,
            t.risk_reviewed_at,
            rev.full_name AS reviewed_by_name,
            t.issued_at,
            s.full_name AS student_name,
            s.email AS student_email,
            s.roll_number,
            s.is_verified,
            col.short_code AS college_short_code,
            col.name AS college_name
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         JOIN students s ON s.id = COALESCE(t.student_id, t.user_id)
         LEFT JOIN colleges col ON col.id = s.college_id
         LEFT JOIN organizers rev ON rev.id = t.risk_reviewed_by
         {$listWhereSql}
         ORDER BY t.fraud_risk_score DESC, t.issued_at DESC
         LIMIT 100"
    );
    $rowsStmt->execute($listParams);

    $items = [];
    foreach ($rowsStmt->fetchAll() as $r) {
        if (!is_array($r)) {
            continue;
        }
        $score = round((float) $r['fraud_risk_score'], 2);
        $level = $score >= 0.70 ? 'high' : ($score >= 0.35 ? 'medium' : 'low');

        $flags = [];
        if (isset($r['fraud_flags']) && is_string($r['fraud_flags'])) {
            $decoded = json_decode($r['fraud_flags'], true);
            if (is_array($decoded)) {
                $flags = array_values(array_map('strval', $decoded));
            }
        }

        $fp = isset($r['device_fingerprint']) && is_string($r['device_fingerprint']) && $r['device_fingerprint'] !== ''
            ? $r['device_fingerprint']
            : null;

        $items[] = [
            'ticket_id' => strtolower((string) $r['ticket_id']),
            'ticket_code' => (string) $r['ticket_code'],
            'event_id' => strtolower((string) $r['event_id']),
            'event_title' => (string) $r['event_title'],
            'booking_device' => isset($r['booking_device']) && $r['booking_device'] !== null ? (string) $r['booking_device'] : null,
            'device_fingerprint_prefix' => $fp !== null ? substr($fp, 0, 12) : null,
            'booking_ip' => isset($r['booking_ip']) && $r['booking_ip'] !== null ? (string) $r['booking_ip'] : null,
            'fraud_risk_score' => $score,
            'risk_level' => $level,
            'flags' => $flags,
            'risk_reviewed_at' => isset($r['risk_reviewed_at']) && $r['risk_reviewed_at'] !== null ? (string) $r['risk_reviewed_at'] : null,
            'reviewed_by_name' => isset($r['reviewed_by_name']) && $r['reviewed_by_name'] !== null ? (string) $r['reviewed_by_name'] : null,
            'issued_at' => (string) ($r['issued_at'] ?? ''),
            'student_name' => (string) $r['student_name'],
            'student_email' => (string) $r['student_email'],
            'roll_number' => isset($r['roll_number']) && $r['roll_number'] !== null && $r['roll_number'] !== '' ? (string) $r['roll_number'] : null,
            'is_verified' => unitik_to_bool($r['is_verified'] ?? false),
            'college' => isset($r['college_short_code']) && $r['college_short_code'] !== null && $r['college_short_code'] !== ''
                ? (string) $r['college_short_code']
                : (isset($r['college_name']) && $r['college_name'] !== null ? (string) $r['college_name'] : null),
        ];
    }

    unitik_json(200, [
        'ok' => true,
        'generated_at' => gmdate('c'),
        'summary' => [
            'total_tickets' => (int) ($sumRow['total_tickets'] ?? 0),
            'high_risk' => (int) ($sumRow['high_risk'] ?? 0),
            'medium_risk' => (int) ($sumRow['medium_risk'] ?? 0),
            'unreviewed_flagged' => (int) ($sumRow['unreviewed_flagged'] ?? 0),
            'max_score' => round((float) ($sumRow['max_score'] ?? 0.0), 2),
        ],
        'device_clusters' => $deviceClusters,
        'items' => $items,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Fraud risk data could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}