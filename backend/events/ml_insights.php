<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/../core/ml_client.php';
require_once __DIR__ . '/common.php';

unitik_bootstrap(false);
unitik_require_method('GET');

try {
    $user = unitik_require_planner();
    $pdo = db();

    $selectedEventId = isset($_GET['event_id']) && is_string($_GET['event_id']) && trim($_GET['event_id']) !== ''
        ? strtolower(trim($_GET['event_id']))
        : null;
    if ($selectedEventId !== null && !unitik_is_uuid($selectedEventId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid event_id parameter.']);
    }

    if ($selectedEventId !== null) {
        $targetEvent = unitik_find_event($selectedEventId);
        if ($targetEvent === null) {
            unitik_json(404, ['ok' => false, 'error' => 'Event not found.']);
        }
        if (!unitik_can_manage_event($user, (string) ($targetEvent['organizer_id'] ?? ''))) {
            unitik_json(403, ['ok' => false, 'error' => 'You can only view ML insights for events you published.']);
        }
        $scopedIds = [$selectedEventId];
    } else {
        if ($user['role'] === 'admin') {
            $idStmt = $pdo->prepare('SELECT id FROM events ORDER BY event_date ASC NULLS LAST');
            $idStmt->execute();
        } else {
            $idStmt = $pdo->prepare('SELECT id FROM events WHERE organizer_id = :organizer_id ORDER BY event_date ASC NULLS LAST');
            $idStmt->execute(['organizer_id' => $user['id']]);
        }
        $scopedIds = [];
        foreach ($idStmt->fetchAll() as $r) {
            if (is_array($r) && isset($r['id'])) {
                $scopedIds[] = strtolower((string) $r['id']);
            }
        }
    }

    if (count($scopedIds) === 0) {
        unitik_json(200, [
            'ok' => true,
            'selected_event_id' => $selectedEventId,
            'forecast' => null,
            'tier_pricing' => [],
        ]);
    }

    $ph = implode(', ', array_fill(0, count($scopedIds), '?'));

    // Event dates & page views
    $evStmt = $pdo->prepare(
        "SELECT id, title, event_date, COALESCE(page_views, 0) AS page_views
         FROM events
         WHERE id IN ({$ph})"
    );
    $evStmt->execute($scopedIds);

    $now = time();
    $eventDates = [];
    $totalViews = 0;
    $nearestFutureDays = null;

    foreach ($evStmt->fetchAll() as $evRow) {
        if (!is_array($evRow)) {
            continue;
        }
        $eid = strtolower((string) $evRow['id']);
        $totalViews += (int) ($evRow['page_views'] ?? 0);
        $ts = !empty($evRow['event_date']) ? strtotime((string) $evRow['event_date']) : false;
        $days = $ts !== false ? max(0.0, ($ts - $now) / 86400.0) : 0.0;
        $eventDates[$eid] = $days;
        if ($days > 0 && ($nearestFutureDays === null || $days < $nearestFutureDays)) {
            $nearestFutureDays = $days;
        }
    }

    // Tier stats in scope (cap at 12 tiers to keep surge-pricing latency tight)
    $tierStmt = $pdo->prepare(
        "SELECT tt.id, tt.event_id, e.title AS event_title, tt.name, tt.price, tt.capacity,
                (
                    (SELECT COUNT(*) FROM tickets t WHERE t.tier_id = tt.id)
                    +
                    (SELECT COUNT(*) FROM ticket_entitlements te WHERE te.tier_id = tt.id)
                ) AS sold,
                (
                    (SELECT COUNT(*) FROM tickets t WHERE t.tier_id = tt.id AND t.scan_status = TRUE)
                    +
                    (SELECT COUNT(*) FROM ticket_entitlements te WHERE te.tier_id = tt.id AND te.scan_status = TRUE)
                ) AS checked_in,
                (
                    SELECT COUNT(*) FROM ticket_waitlist w
                    WHERE w.tier_id = tt.id AND w.status = 'waiting'
                ) AS waitlist_waiting
         FROM ticket_tiers tt
         JOIN events e ON e.id = tt.event_id
         WHERE tt.event_id IN ({$ph})
         ORDER BY e.event_date ASC NULLS LAST, tt.sort_order ASC, tt.created_at ASC"
    );
    $tierStmt->execute($scopedIds);
    $tierRows = $tierStmt->fetchAll();

    $totalCapacity = 0;
    $totalSold = 0;
    $totalCheckedIn = 0;
    $totalWaitlist = 0;
    $priceSum = 0.0;
    $priceCount = 0;

    foreach ($tierRows as $tr) {
        if (!is_array($tr)) {
            continue;
        }
        $totalCapacity += (int) $tr['capacity'];
        $totalSold += (int) $tr['sold'];
        $totalCheckedIn += (int) $tr['checked_in'];
        $totalWaitlist += (int) $tr['waitlist_waiting'];
        $priceSum += (float) $tr['price'];
        $priceCount++;
    }

    // 14-day unified booking timeline across standalone + Umbrella Fest entitlements
    $tlStmt = $pdo->prepare(
        "WITH regs AS (
            SELECT t.issued_at AS registered_at
            FROM tickets t
            JOIN events e ON e.id = t.event_id
            WHERE COALESCE(e.event_kind, 'standalone') = 'standalone'
              AND t.event_id IN ({$ph})
              AND t.issued_at IS NOT NULL

            UNION ALL

            SELECT te.granted_at AS registered_at
            FROM ticket_entitlements te
            WHERE te.event_id IN ({$ph})
              AND te.granted_at IS NOT NULL
        )
        SELECT TO_CHAR(registered_at, 'YYYY-MM-DD') AS day, COUNT(*) AS bookings
        FROM regs
        GROUP BY day
        ORDER BY day ASC"
    );
    $tlStmt->execute(array_merge($scopedIds, $scopedIds));

    $timeline = [];
    foreach ($tlStmt->fetchAll() as $pt) {
        if (is_array($pt) && !empty($pt['day'])) {
            $timeline[] = [
                'day' => (string) $pt['day'],
                'bookings' => (int) $pt['bookings'],
            ];
        }
    }
    if (count($timeline) > 14) {
        $timeline = array_slice($timeline, -14);
    }

    $observedCheckInPct = $totalSold > 0 ? round(($totalCheckedIn / $totalSold) * 100.0, 1) : 0.0;
    $daysUntil = $selectedEventId !== null
        ? ($eventDates[$selectedEventId] ?? 0.0)
        : ($nearestFutureDays ?? 0.0);

    $forecast = unitik_ml_predict_turnout([
        'capacity' => $totalCapacity,
        'sold' => $totalSold,
        'page_views' => $totalViews,
        'waitlist_waiting' => $totalWaitlist,
        'days_until_event' => round($daysUntil, 2),
        'avg_price' => $priceCount > 0 ? round($priceSum / $priceCount, 2) : 0.0,
        'observed_check_in_rate_pct' => $observedCheckInPct,
        'booking_timeline' => $timeline,
    ]);

    $dailyVelocity = (float) ($forecast['daily_velocity'] ?? 0.0);
    $tierPricing = [];
    $cappedTiers = array_slice($tierRows, 0, 12);
    $tierCount = max(1, count($cappedTiers));

    foreach ($cappedTiers as $tr) {
        if (!is_array($tr)) {
            continue;
        }
        $eid = strtolower((string) $tr['event_id']);
        $tierDays = $eventDates[$eid] ?? 0.0;
        $tierCap = (int) $tr['capacity'];
        $tierSold = (int) $tr['sold'];
        $tierShare = $totalSold > 0 ? ($tierSold / $totalSold) : (1.0 / $tierCount);

        $surge = unitik_ml_surge_pricing([
            'base_price' => (float) $tr['price'],
            'capacity' => $tierCap,
            'sold' => $tierSold,
            'waitlist_waiting' => (int) $tr['waitlist_waiting'],
            'days_until_event' => round($tierDays, 2),
            'daily_velocity' => round($dailyVelocity * $tierShare, 2),
        ]);

        $tierPricing[] = [
            'tier_id' => strtolower((string) $tr['id']),
            'event_id' => $eid,
            'event_title' => (string) $tr['event_title'],
            'tier_name' => (string) $tr['name'],
            'capacity' => $tierCap,
            'sold' => $tierSold,
            'waitlist_waiting' => (int) $tr['waitlist_waiting'],
            'base_price' => number_format((float) ($surge['base_price'] ?? $tr['price']), 2, '.', ''),
            'suggested_price' => number_format((float) ($surge['suggested_price'] ?? $tr['price']), 2, '.', ''),
            'multiplier' => (float) ($surge['multiplier'] ?? 1.0),
            'delta_pct' => (float) ($surge['delta_pct'] ?? 0.0),
            'demand_tier' => (string) ($surge['demand_tier'] ?? 'steady'),
            'reason' => (string) ($surge['reason'] ?? ''),
            'model' => (string) ($surge['model'] ?? 'python-surge'),
        ];
    }

    unitik_json(200, [
        'ok' => true,
        'generated_at' => gmdate('c'),
        'selected_event_id' => $selectedEventId,
        'forecast' => $forecast,
        'tier_pricing' => $tierPricing,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'ML insights could not be generated.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}