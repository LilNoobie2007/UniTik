<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

unitik_bootstrap(false);
unitik_require_method('GET');

/**
 * Shared registrations CTE unifying standalone tickets and Umbrella Fest entitlements
 * without double-counting Master QR container rows.
 *
 * Expects two identical placeholder lists: $ph1 (standalone tickets), $ph2 (entitlements).
 */
function unitik_analytics_registrations_cte(string $ph1, string $ph2): string
{
    return "WITH registrations AS (
        SELECT
            CONCAT('t:', CAST(t.id AS text)) AS row_key,
            t.event_id,
            e.title AS event_title,
            COALESCE(e.event_kind, 'standalone') AS event_kind,
            UPPER(t.ticket_hash) AS ticket_code,
            COALESCE(tt.name, 'General Admission') AS tier_name,
            COALESCE(tt.price, 0) AS tier_price,
            CAST(t.team_name AS text) AS team_name,
            FALSE AS is_auto_gate,
            COALESCE(t.scan_status, FALSE) AS is_checked_in,
            CAST(NULL AS text) AS scanned_at,
            CAST(NULL AS text) AS scanned_gate,
            t.issued_at AS registered_at,
            s.full_name AS student_name,
            s.email AS student_email,
            CAST(s.roll_number AS text) AS roll_number,
            CAST(col.name AS text) AS college_name,
            CAST(col.short_code AS text) AS college_short_code
        FROM tickets t
        JOIN events e ON e.id = t.event_id
        JOIN students s ON s.id = COALESCE(t.student_id, t.user_id)
        LEFT JOIN colleges col ON col.id = s.college_id
        LEFT JOIN ticket_tiers tt ON tt.id = t.tier_id
        WHERE COALESCE(e.event_kind, 'standalone') = 'standalone'
          AND t.event_id IN ({$ph1})

        UNION ALL

        SELECT
            CONCAT('e:', CAST(te.id AS text)) AS row_key,
            te.event_id,
            e.title AS event_title,
            COALESCE(e.event_kind, 'sub_event') AS event_kind,
            UPPER(t.ticket_hash) AS ticket_code,
            COALESCE(
                tt.name,
                CASE WHEN te.is_auto_gate THEN 'Complimentary Gate Pass' ELSE 'General Admission' END
            ) AS tier_name,
            COALESCE(tt.price, 0) AS tier_price,
            CAST(te.team_name AS text) AS team_name,
            COALESCE(te.is_auto_gate, FALSE) AS is_auto_gate,
            COALESCE(te.scan_status, FALSE) AS is_checked_in,
            CAST(te.scanned_at AS text) AS scanned_at,
            CAST(te.scanned_gate AS text) AS scanned_gate,
            te.granted_at AS registered_at,
            s.full_name AS student_name,
            s.email AS student_email,
            CAST(s.roll_number AS text) AS roll_number,
            CAST(col.name AS text) AS college_name,
            CAST(col.short_code AS text) AS college_short_code
        FROM ticket_entitlements te
        JOIN tickets t ON t.id = te.ticket_id
        JOIN events e ON e.id = te.event_id
        JOIN students s ON s.id = COALESCE(t.student_id, t.user_id)
        LEFT JOIN colleges col ON col.id = s.college_id
        LEFT JOIN ticket_tiers tt ON tt.id = te.tier_id
        WHERE te.event_id IN ({$ph2})
    )";
}

function unitik_pct(int $part, int $whole): float
{
    if ($whole <= 0) {
        return 0.0;
    }
    return round(($part / $whole) * 100, 1);
}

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
            unitik_json(403, ['ok' => false, 'error' => 'You can only view analytics for events you published.']);
        }
    }

    $statusFilter = isset($_GET['status']) && is_string($_GET['status'])
        ? strtolower(trim($_GET['status']))
        : 'all';
    if (!in_array($statusFilter, ['all', 'checked_in', 'pending'], true)) {
        $statusFilter = 'all';
    }

    $search = isset($_GET['q']) && is_string($_GET['q']) ? trim($_GET['q']) : '';
    if (strlen($search) > 100) {
        $search = substr($search, 0, 100);
    }

    // Load all events managed by this planner (or all events for super-admin)
    if ($user['role'] === 'admin') {
        $evStmt = $pdo->prepare(
            'SELECT e.id, e.title, e.event_kind, e.parent_event_id, e.event_date,
                    COALESCE(e.page_views, 0) AS page_views,
                    v.venue_name AS venue,
                    c.name AS committee_name
             FROM events e
             LEFT JOIN venues v ON v.id = e.venue_id
             LEFT JOIN committees c ON c.id = e.committee_id
             ORDER BY e.event_date ASC NULLS LAST'
        );
        $evStmt->execute();
    } else {
        $evStmt = $pdo->prepare(
            'SELECT e.id, e.title, e.event_kind, e.parent_event_id, e.event_date,
                    COALESCE(e.page_views, 0) AS page_views,
                    v.venue_name AS venue,
                    c.name AS committee_name
             FROM events e
             LEFT JOIN venues v ON v.id = e.venue_id
             LEFT JOIN committees c ON c.id = e.committee_id
             WHERE e.organizer_id = :organizer_id
             ORDER BY e.event_date ASC NULLS LAST'
        );
        $evStmt->execute(['organizer_id' => $user['id']]);
    }

    $managedEvents = [];
    $allManagedIds = [];
    foreach ($evStmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $eid = strtolower((string) $row['id']);
        $allManagedIds[] = $eid;
        $managedEvents[$eid] = [
            'id' => $eid,
            'title' => (string) $row['title'],
            'event_kind' => isset($row['event_kind']) && $row['event_kind'] !== null ? (string) $row['event_kind'] : 'standalone',
            'parent_event_id' => isset($row['parent_event_id']) && $row['parent_event_id'] !== null && $row['parent_event_id'] !== ''
                ? strtolower((string) $row['parent_event_id'])
                : null,
            'event_date' => isset($row['event_date']) && $row['event_date'] !== null ? (string) $row['event_date'] : '',
            'venue' => isset($row['venue']) && $row['venue'] !== null && $row['venue'] !== ''
                ? (string) $row['venue']
                : 'To be announced',
            'committee_name' => isset($row['committee_name']) && $row['committee_name'] !== null && $row['committee_name'] !== ''
                ? (string) $row['committee_name']
                : null,
            'page_views' => (int) ($row['page_views'] ?? 0),
            'capacity' => 0,
            'booked' => 0,
            'checked_in' => 0,
            'revenue' => '0.00',
            'waitlist_waiting' => 0,
            'waitlist_promoted' => 0,
        ];
    }

    if (count($allManagedIds) === 0) {
        unitik_json(200, [
            'ok' => true,
            'generated_at' => gmdate('c'),
            'selected_event_id' => $selectedEventId,
            'events' => [],
            'summary' => [
                'events_count' => 0,
                'total_capacity' => 0,
                'total_booked' => 0,
                'total_remaining' => 0,
                'fill_rate_pct' => 0.0,
                'total_checked_in' => 0,
                'pending_check_ins' => 0,
                'check_in_rate_pct' => 0.0,
                'gross_revenue' => '0.00',
                'total_views' => 0,
                'view_to_booking_pct' => 0.0,
                'waitlist_waiting' => 0,
                'waitlist_promoted' => 0,
            ],
            'tiers' => [],
            'booking_timeline' => [],
            'college_breakdown' => [],
            'roster' => [],
            'roster_total' => 0,
            'roster_truncated' => false,
            'waitlist' => [],
        ]);
    }

    $allPh = implode(', ', array_fill(0, count($allManagedIds), '?'));

    // Per-event capacity from ticket_tiers (for the event selector summary list)
    $capStmt = $pdo->prepare(
        "SELECT event_id, COALESCE(SUM(capacity), 0) AS cap
         FROM ticket_tiers
         WHERE event_id IN ({$allPh})
         GROUP BY event_id"
    );
    $capStmt->execute($allManagedIds);
    foreach ($capStmt->fetchAll() as $row) {
        if (is_array($row)) {
            $eid = strtolower((string) $row['event_id']);
            if (isset($managedEvents[$eid])) {
                $managedEvents[$eid]['capacity'] = (int) $row['cap'];
            }
        }
    }

    // Per-event booked, checked_in, and revenue
    $allCte = unitik_analytics_registrations_cte($allPh, $allPh);
    $evAggStmt = $pdo->prepare(
        $allCte . '
        SELECT event_id,
               COUNT(*) AS booked,
               SUM(CASE WHEN is_checked_in THEN 1 ELSE 0 END) AS checked_in,
               COALESCE(SUM(tier_price), 0) AS revenue
        FROM registrations
        GROUP BY event_id'
    );
    $evAggStmt->execute(array_merge($allManagedIds, $allManagedIds));
    foreach ($evAggStmt->fetchAll() as $row) {
        if (is_array($row)) {
            $eid = strtolower((string) $row['event_id']);
            if (isset($managedEvents[$eid])) {
                $managedEvents[$eid]['booked'] = (int) $row['booked'];
                $managedEvents[$eid]['checked_in'] = (int) $row['checked_in'];
                $managedEvents[$eid]['revenue'] = number_format((float) $row['revenue'], 2, '.', '');
            }
        }
    }

    // Per-event waitlist counts
    $wlAggStmt = $pdo->prepare(
        "SELECT event_id,
                SUM(CASE WHEN status = 'waiting' THEN 1 ELSE 0 END) AS waiting_cnt,
                SUM(CASE WHEN status = 'promoted' THEN 1 ELSE 0 END) AS promoted_cnt
         FROM ticket_waitlist
         WHERE event_id IN ({$allPh})
         GROUP BY event_id"
    );
    $wlAggStmt->execute($allManagedIds);
    foreach ($wlAggStmt->fetchAll() as $row) {
        if (is_array($row)) {
            $eid = strtolower((string) $row['event_id']);
            if (isset($managedEvents[$eid])) {
                $managedEvents[$eid]['waitlist_waiting'] = (int) $row['waiting_cnt'];
                $managedEvents[$eid]['waitlist_promoted'] = (int) $row['promoted_cnt'];
            }
        }
    }

    // Scope metrics to either the selected event or the full managed portfolio
    $scopedIds = $selectedEventId !== null ? [$selectedEventId] : $allManagedIds;
    $scopedPh = implode(', ', array_fill(0, count($scopedIds), '?'));
    $scopedCte = unitik_analytics_registrations_cte($scopedPh, $scopedPh);

    $totalCapacity = 0;
    $totalBooked = 0;
    $totalCheckedIn = 0;
    $grossRevenue = 0.0;
    $totalViews = 0;
    $waitlistWaiting = 0;
    $waitlistPromoted = 0;

    foreach ($scopedIds as $sid) {
        if (!isset($managedEvents[$sid])) {
            continue;
        }
        $ev = $managedEvents[$sid];
        $totalCapacity += $ev['capacity'];
        $totalBooked += $ev['booked'];
        $totalCheckedIn += $ev['checked_in'];
        $grossRevenue += (float) $ev['revenue'];
        $totalViews += $ev['page_views'];
        $waitlistWaiting += $ev['waitlist_waiting'];
        $waitlistPromoted += $ev['waitlist_promoted'];
    }

    // Tier-level revenue & fill-rate breakdown
    $tiersStmt = $pdo->prepare(
        "SELECT tt.id, tt.event_id, e.title AS event_title, tt.name, tt.price, tt.capacity, tt.sort_order,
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
         WHERE tt.event_id IN ({$scopedPh})
         ORDER BY e.event_date ASC NULLS LAST, tt.sort_order ASC, tt.created_at ASC"
    );
    $tiersStmt->execute($scopedIds);

    $tiers = [];
    foreach ($tiersStmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $cap = (int) $row['capacity'];
        $sold = (int) $row['sold'];
        $checked = (int) $row['checked_in'];
        $price = (float) $row['price'];
        $tiers[] = [
            'tier_id' => strtolower((string) $row['id']),
            'event_id' => strtolower((string) $row['event_id']),
            'event_title' => (string) $row['event_title'],
            'name' => (string) $row['name'],
            'price' => number_format($price, 2, '.', ''),
            'capacity' => $cap,
            'sold' => $sold,
            'remaining' => max(0, $cap - $sold),
            'checked_in' => $checked,
            'fill_rate_pct' => unitik_pct($sold, $cap),
            'check_in_rate_pct' => unitik_pct($checked, $sold),
            'revenue' => number_format($sold * $price, 2, '.', ''),
            'waitlist_waiting' => (int) $row['waitlist_waiting'],
        ];
    }

    // Daily booking & revenue velocity (last 30 active days)
    $timelineStmt = $pdo->prepare(
        $scopedCte . "
        SELECT TO_CHAR(registered_at, 'YYYY-MM-DD') AS day,
               COUNT(*) AS bookings,
               COALESCE(SUM(tier_price), 0) AS revenue
        FROM registrations
        WHERE registered_at IS NOT NULL
        GROUP BY day
        ORDER BY day ASC"
    );
    $timelineStmt->execute(array_merge($scopedIds, $scopedIds));
    $timeline = [];
    foreach ($timelineStmt->fetchAll() as $row) {
        if (!is_array($row) || !isset($row['day']) || $row['day'] === null) {
            continue;
        }
        $timeline[] = [
            'day' => (string) $row['day'],
            'bookings' => (int) $row['bookings'],
            'revenue' => number_format((float) $row['revenue'], 2, '.', ''),
        ];
    }
    if (count($timeline) > 30) {
        $timeline = array_slice($timeline, -30);
    }

    // Top 10 colleges by confirmed registrations
    $collegeStmt = $pdo->prepare(
        $scopedCte . "
        SELECT COALESCE(NULLIF(TRIM(college_name), ''), 'Unassigned College') AS college_name,
               college_short_code,
               COUNT(*) AS attendee_count,
               SUM(CASE WHEN is_checked_in THEN 1 ELSE 0 END) AS checked_in_count
        FROM registrations
        GROUP BY COALESCE(NULLIF(TRIM(college_name), ''), 'Unassigned College'), college_short_code
        ORDER BY attendee_count DESC, college_name ASC
        LIMIT 10"
    );
    $collegeStmt->execute(array_merge($scopedIds, $scopedIds));
    $collegeBreakdown = [];
    foreach ($collegeStmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $collegeBreakdown[] = [
            'college_name' => (string) $row['college_name'],
            'short_code' => isset($row['college_short_code']) && $row['college_short_code'] !== null && $row['college_short_code'] !== ''
                ? (string) $row['college_short_code']
                : null,
            'count' => (int) $row['attendee_count'],
            'checked_in' => (int) $row['checked_in_count'],
        ];
    }

    // Filtered attendee roster (capped at 250 rows; CSV exports full set)
    $rosterConditions = [];
    $rosterFilterParams = [];
    if ($statusFilter === 'checked_in') {
        $rosterConditions[] = 'is_checked_in = TRUE';
    } elseif ($statusFilter === 'pending') {
        $rosterConditions[] = 'is_checked_in = FALSE';
    }
    if ($search !== '') {
        $pattern = '%' . $search . '%';
        $rosterConditions[] = "(
            student_name ILIKE ?
            OR student_email ILIKE ?
            OR COALESCE(roll_number, '') ILIKE ?
            OR COALESCE(team_name, '') ILIKE ?
            OR COALESCE(college_name, '') ILIKE ?
            OR COALESCE(college_short_code, '') ILIKE ?
            OR ticket_code ILIKE ?
            OR event_title ILIKE ?
            OR tier_name ILIKE ?
        )";
        $rosterFilterParams = array_fill(0, 9, $pattern);
    }
    $rosterWhere = count($rosterConditions) > 0
        ? ' WHERE ' . implode(' AND ', $rosterConditions)
        : '';

    $rosterCountStmt = $pdo->prepare(
        $scopedCte . ' SELECT COUNT(*) AS total FROM registrations' . $rosterWhere
    );
    $rosterCountStmt->execute(array_merge($scopedIds, $scopedIds, $rosterFilterParams));
    $rosterTotal = (int) ($rosterCountStmt->fetch()['total'] ?? 0);

    $rosterStmt = $pdo->prepare(
        $scopedCte . '
        SELECT row_key, event_id, event_title, event_kind, ticket_code, tier_name, tier_price,
               team_name, is_auto_gate, is_checked_in, scanned_at, scanned_gate, registered_at,
               student_name, student_email, roll_number, college_name, college_short_code
        FROM registrations'
        . $rosterWhere
        . ' ORDER BY registered_at DESC NULLS LAST
            LIMIT 250'
    );
    $rosterStmt->execute(array_merge($scopedIds, $scopedIds, $rosterFilterParams));

    $roster = [];
    foreach ($rosterStmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $roster[] = [
            'row_key' => (string) $row['row_key'],
            'event_id' => strtolower((string) $row['event_id']),
            'event_title' => (string) $row['event_title'],
            'event_kind' => (string) $row['event_kind'],
            'ticket_code' => (string) $row['ticket_code'],
            'tier_name' => (string) $row['tier_name'],
            'tier_price' => number_format((float) $row['tier_price'], 2, '.', ''),
            'team_name' => isset($row['team_name']) && $row['team_name'] !== null && $row['team_name'] !== ''
                ? (string) $row['team_name']
                : null,
            'is_auto_gate' => unitik_to_bool($row['is_auto_gate'] ?? false),
            'is_checked_in' => unitik_to_bool($row['is_checked_in'] ?? false),
            'scanned_at' => isset($row['scanned_at']) && $row['scanned_at'] !== null && $row['scanned_at'] !== ''
                ? (string) $row['scanned_at']
                : null,
            'scanned_gate' => isset($row['scanned_gate']) && $row['scanned_gate'] !== null && $row['scanned_gate'] !== ''
                ? (string) $row['scanned_gate']
                : null,
            'registered_at' => isset($row['registered_at']) && $row['registered_at'] !== null
                ? (string) $row['registered_at']
                : null,
            'student_name' => (string) $row['student_name'],
            'student_email' => (string) $row['student_email'],
            'roll_number' => isset($row['roll_number']) && $row['roll_number'] !== null && $row['roll_number'] !== ''
                ? (string) $row['roll_number']
                : null,
            'college_name' => isset($row['college_name']) && $row['college_name'] !== null && $row['college_name'] !== ''
                ? (string) $row['college_name']
                : null,
            'college_short_code' => isset($row['college_short_code']) && $row['college_short_code'] !== null && $row['college_short_code'] !== ''
                ? (string) $row['college_short_code']
                : null,
        ];
    }

    // Active FIFO waitlist preview (up to 100 waiting entries)
    $wlRowsStmt = $pdo->prepare(
        "WITH ranked AS (
            SELECT w.id, w.event_id, w.tier_id, w.student_id, w.team_name, w.created_at,
                   ROW_NUMBER() OVER (PARTITION BY w.tier_id ORDER BY w.created_at ASC, w.id ASC) AS queue_position
            FROM ticket_waitlist w
            WHERE w.status = 'waiting'
        )
        SELECT r.id, r.event_id, e.title AS event_title, tt.name AS tier_name,
               r.queue_position, r.team_name, r.created_at AS joined_at,
               s.full_name AS student_name, s.email AS student_email, s.roll_number,
               col.name AS college_name, col.short_code AS college_short_code
        FROM ranked r
        JOIN events e ON e.id = r.event_id
        JOIN ticket_tiers tt ON tt.id = r.tier_id
        JOIN students s ON s.id = r.student_id
        LEFT JOIN colleges col ON col.id = s.college_id
        WHERE r.event_id IN ({$scopedPh})
        ORDER BY e.event_date ASC NULLS LAST, tt.sort_order ASC, r.queue_position ASC
        LIMIT 100"
    );
    $wlRowsStmt->execute($scopedIds);

    $waitlist = [];
    foreach ($wlRowsStmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $waitlist[] = [
            'id' => strtolower((string) $row['id']),
            'event_id' => strtolower((string) $row['event_id']),
            'event_title' => (string) $row['event_title'],
            'tier_name' => (string) $row['tier_name'],
            'position' => (int) ($row['queue_position'] ?? 1),
            'team_name' => isset($row['team_name']) && $row['team_name'] !== null && $row['team_name'] !== ''
                ? (string) $row['team_name']
                : null,
            'joined_at' => (string) $row['joined_at'],
            'student_name' => (string) $row['student_name'],
            'student_email' => (string) $row['student_email'],
            'roll_number' => isset($row['roll_number']) && $row['roll_number'] !== null && $row['roll_number'] !== ''
                ? (string) $row['roll_number']
                : null,
            'college_name' => isset($row['college_name']) && $row['college_name'] !== null && $row['college_name'] !== ''
                ? (string) $row['college_name']
                : null,
            'college_short_code' => isset($row['college_short_code']) && $row['college_short_code'] !== null && $row['college_short_code'] !== ''
                ? (string) $row['college_short_code']
                : null,
        ];
    }

    unitik_json(200, [
        'ok' => true,
        'generated_at' => gmdate('c'),
        'selected_event_id' => $selectedEventId,
        'events' => array_values($managedEvents),
        'summary' => [
            'events_count' => count($scopedIds),
            'total_capacity' => $totalCapacity,
            'total_booked' => $totalBooked,
            'total_remaining' => max(0, $totalCapacity - $totalBooked),
            'fill_rate_pct' => unitik_pct($totalBooked, $totalCapacity),
            'total_checked_in' => $totalCheckedIn,
            'pending_check_ins' => max(0, $totalBooked - $totalCheckedIn),
            'check_in_rate_pct' => unitik_pct($totalCheckedIn, $totalBooked),
            'gross_revenue' => number_format($grossRevenue, 2, '.', ''),
            'total_views' => $totalViews,
            'view_to_booking_pct' => unitik_pct($totalBooked, $totalViews),
            'waitlist_waiting' => $waitlistWaiting,
            'waitlist_promoted' => $waitlistPromoted,
        ],
        'tiers' => $tiers,
        'booking_timeline' => $timeline,
        'college_breakdown' => $collegeBreakdown,
        'roster' => $roster,
        'roster_total' => $rosterTotal,
        'roster_truncated' => $rosterTotal > count($roster),
        'waitlist' => $waitlist,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Analytics could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}