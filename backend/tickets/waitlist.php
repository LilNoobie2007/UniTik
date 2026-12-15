<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method !== 'GET' && $method !== 'POST') {
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

$body = $method === 'GET' ? unitik_bootstrap(false, false) : unitik_bootstrap(true, true);

$pdo = null;

try {
    $student = unitik_require_student();
    $pdo = db();

    if ($method === 'GET') {
        unitik_json(200, [
            'ok' => true,
            'waitlist' => unitik_fetch_student_waitlist($pdo, $student['id']),
        ]);
    }

    unitik_rate_limit('waitlist_student', 20, 300, $student['id']);

    $action = isset($body['action']) && is_string($body['action'])
        ? strtolower(trim($body['action']))
        : 'join';

    if ($action === 'leave') {
        $waitlistId = isset($body['waitlist_id']) && is_string($body['waitlist_id'])
            ? strtolower(trim($body['waitlist_id']))
            : '';
        $tierId = isset($body['tier_id']) && is_string($body['tier_id'])
            ? strtolower(trim($body['tier_id']))
            : '';

        if ($waitlistId !== '' && unitik_is_uuid($waitlistId)) {
            $upd = $pdo->prepare(
                "UPDATE ticket_waitlist
                 SET status = 'cancelled'
                 WHERE id = :id AND student_id = :student_id AND status = 'waiting'"
            );
            $upd->execute([
                'id' => $waitlistId,
                'student_id' => $student['id'],
            ]);
        } elseif ($tierId !== '' && unitik_is_uuid($tierId)) {
            $upd = $pdo->prepare(
                "UPDATE ticket_waitlist
                 SET status = 'cancelled'
                 WHERE tier_id = :tier_id AND student_id = :student_id AND status = 'waiting'"
            );
            $upd->execute([
                'tier_id' => $tierId,
                'student_id' => $student['id'],
            ]);
        } else {
            unitik_json(400, ['ok' => false, 'error' => 'A valid waitlist_id or tier_id is required.']);
        }

        unitik_json(200, [
            'ok' => true,
            'message' => 'Removed from the waitlist queue.',
            'waitlist' => unitik_fetch_student_waitlist($pdo, $student['id']),
        ]);
    }

    if ($action !== 'join') {
        unitik_json(400, ['ok' => false, 'error' => 'Unsupported waitlist action.']);
    }

    $eventId = isset($body['event_id']) && is_string($body['event_id'])
        ? strtolower(trim($body['event_id']))
        : '';
    $tierId = isset($body['tier_id']) && is_string($body['tier_id'])
        ? strtolower(trim($body['tier_id']))
        : '';
    $rawTeamName = isset($body['team_name']) && is_string($body['team_name'])
        ? trim($body['team_name'])
        : '';

    if (!unitik_is_uuid($eventId) || !unitik_is_uuid($tierId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Valid event_id and tier_id are required to join a waitlist.']);
    }

    $pdo->beginTransaction();

    $metaStmt = $pdo->prepare(
        'SELECT e.id, e.title, e.event_kind, e.parent_event_id, e.committee_id,
                pe.committee_id AS parent_committee_id,
                e.team_mode, e.max_tickets_per_user,
                tt.id AS tier_id, tt.name AS tier_name, tt.capacity AS tier_capacity
         FROM events e
         JOIN ticket_tiers tt ON tt.id = :tier_id AND tt.event_id = e.id
         LEFT JOIN events pe ON pe.id = e.parent_event_id
         WHERE e.id = :event_id
         LIMIT 1
         FOR UPDATE OF tt'
    );
    $metaStmt->execute([
        'tier_id' => $tierId,
        'event_id' => $eventId,
    ]);
    $meta = $metaStmt->fetch();
    if ($meta === false) {
        $pdo->rollBack();
        unitik_json(404, ['ok' => false, 'error' => 'Event or ticket tier not found.']);
    }

    // Enforce PR college blacklist before entering the queue
    $committeeIds = [];
    if (!empty($meta['committee_id'])) {
        $committeeIds[] = strtolower((string) $meta['committee_id']);
    }
    if (!empty($meta['parent_committee_id'])) {
        $committeeIds[] = strtolower((string) $meta['parent_committee_id']);
    }
    $blCheck = unitik_check_pr_blacklist_for_student($pdo, $student['id'], $committeeIds);
    if (!$blCheck['allowed']) {
        $pdo->rollBack();
        unitik_json(403, ['ok' => false, 'error' => $blCheck['error'] ?? 'Not eligible for this event.']);
    }

    // Require team_name up front for team events so atomic auto-promotion succeeds cleanly
    $cleanTeamName = null;
    if ((string) ($meta['team_mode'] ?? 'solo') === 'team') {
        $teamLen = function_exists('mb_strlen') ? mb_strlen($rawTeamName) : strlen($rawTeamName);
        if ($teamLen < 2 || $teamLen > 100) {
            $pdo->rollBack();
            unitik_json(400, [
                'ok' => false,
                'error' => 'Enter your team name (2–100 characters) before joining this team waitlist.',
            ]);
        }
        $cleanTeamName = $rawTeamName;
    }

    // Only allow joining waitlist when the tier is actually sold out
    $soldCount = unitik_count_tier_sold($pdo, $tierId);
    $tierCap = (int) ($meta['tier_capacity'] ?? 0);
    if ($soldCount < $tierCap) {
        $pdo->rollBack();
        unitik_json(409, [
            'ok' => false,
            'error' => 'Seats just opened up for ' . (string) $meta['tier_name'] . ' — book directly now!',
        ]);
    }

    $eventKind = (string) ($meta['event_kind'] ?? 'standalone');
    if ($eventKind === 'standalone') {
        $maxPerUser = max(1, (int) ($meta['max_tickets_per_user'] ?? 5));
        $heldStmt = $pdo->prepare(
            'SELECT COUNT(*) AS held
             FROM tickets
             WHERE event_id = :event_id AND (student_id = :sid_1 OR user_id = :sid_2)'
        );
        $heldStmt->execute([
            'event_id' => $eventId,
            'sid_1' => $student['id'],
            'sid_2' => $student['id'],
        ]);
        if ((int) ($heldStmt->fetch()['held'] ?? 0) >= $maxPerUser) {
            $pdo->rollBack();
            unitik_json(409, [
                'ok' => false,
                'error' => 'You already hold the maximum of ' . $maxPerUser . ' ticket(s) for this event.',
            ]);
        }
    } else {
        $festId = $eventKind === 'fest' ? $eventId : strtolower((string) ($meta['parent_event_id'] ?? ''));
        if ($festId !== '') {
            $dupEnt = $pdo->prepare(
                'SELECT te.id
                 FROM ticket_entitlements te
                 JOIN tickets t ON t.id = te.ticket_id
                 WHERE t.event_id = :fest_id
                   AND (t.student_id = :sid_1 OR t.user_id = :sid_2)
                   AND te.event_id = :event_id
                 LIMIT 1'
            );
            $dupEnt->execute([
                'fest_id' => $festId,
                'sid_1' => $student['id'],
                'sid_2' => $student['id'],
                'event_id' => $eventId,
            ]);
            if ($dupEnt->fetch() !== false) {
                $pdo->rollBack();
                unitik_json(409, [
                    'ok' => false,
                    'error' => 'You are already registered for ' . (string) $meta['title'] . ' on your Master Fest QR.',
                ]);
            }
        }
    }

    try {
        $ins = $pdo->prepare(
            "INSERT INTO ticket_waitlist (id, event_id, tier_id, student_id, team_name, status, created_at)
             VALUES (gen_random_uuid(), :event_id, :tier_id, :student_id, :team_name, 'waiting', CURRENT_TIMESTAMP)
             RETURNING id"
        );
        $ins->execute([
            'event_id' => $eventId,
            'tier_id' => $tierId,
            'student_id' => $student['id'],
            'team_name' => $cleanTeamName,
        ]);
        $created = $ins->fetch();
    } catch (PDOException $e) {
        if ((string) $e->getCode() === '23505') {
            $pdo->rollBack();
            unitik_json(409, ['ok' => false, 'error' => 'You are already on the waitlist for this tier.']);
        }
        throw $e;
    }

    $pdo->commit();

    $waitlist = unitik_fetch_student_waitlist($pdo, $student['id']);
    $createdId = is_array($created) && isset($created['id']) ? (string) $created['id'] : '';
    $entry = null;
    foreach ($waitlist as $item) {
        if ($item['id'] === $createdId) {
            $entry = $item;
            break;
        }
    }

    $posLabel = is_array($entry) ? '#' . $entry['position'] : 'in queue';
    unitik_json(201, [
        'ok' => true,
        'message' => 'Joined FIFO waitlist for ' . (string) $meta['title'] . ' (' . (string) $meta['tier_name'] . ') — Position ' . $posLabel . '.',
        'entry' => $entry,
        'waitlist' => $waitlist,
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Waitlist request could not be processed.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}