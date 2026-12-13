<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

unitik_bootstrap(false);
unitik_require_method('GET');

try {
    $user = unitik_require_user();
    $pdo = db();

    $baseSelect =
        'SELECT e.id, e.title, e.description, e.event_date, e.organizer_id,
                e.image_url, e.max_tickets_per_user, e.committee_id,
                e.event_kind, e.parent_event_id, e.team_mode, e.team_min_size, e.team_max_size,
                v.venue_name AS venue, v.venue_url, v.max_capacity AS venue_capacity,
                o.full_name AS organizer_name,
                c.name AS committee_name,
                pe.title AS parent_event_title
         FROM events e
         LEFT JOIN venues v ON v.id = e.venue_id
         LEFT JOIN organizers o ON o.id = e.organizer_id
         LEFT JOIN committees c ON c.id = e.committee_id
         LEFT JOIN events pe ON pe.id = e.parent_event_id';

    if ($user['role'] === 'student') {
        $stmt = $pdo->prepare(
            $baseSelect .
            ' WHERE NOT EXISTS (
                  SELECT 1
                  FROM students st
                  JOIN committee_college_blacklist ccb ON ccb.college_id = st.college_id
                  WHERE st.id = :student_id
                    AND st.college_id IS NOT NULL
                    AND (
                        (e.committee_id IS NOT NULL AND ccb.committee_id = e.committee_id)
                        OR (pe.committee_id IS NOT NULL AND ccb.committee_id = pe.committee_id)
                    )
              )
              ORDER BY e.event_date ASC NULLS LAST'
        );
        $stmt->execute(['student_id' => $user['id']]);
    } else {
        $stmt = $pdo->query($baseSelect . ' ORDER BY e.event_date ASC NULLS LAST');
    }

    if ($stmt === false) {
        unitik_json(500, ['ok' => false, 'error' => 'Events could not be loaded.']);
    }

    $rows = [];
    $eventIds = [];
    foreach ($stmt as $row) {
        if (!is_array($row)) {
            continue;
        }
        $rows[] = $row;
        $eventIds[] = (string) $row['id'];
    }

    $tiersMap = unitik_fetch_tiers_for_events($eventIds);

    $events = [];
    foreach ($rows as $row) {
        $eid = (string) $row['id'];
        $events[] = unitik_event_payload(
            $row,
            unitik_can_manage_event($user, (string) ($row['organizer_id'] ?? '')),
            $tiersMap[$eid] ?? []
        );
    }

    unitik_json(200, ['ok' => true, 'events' => $events]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Events could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}