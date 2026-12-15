<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

unitik_bootstrap(false);
unitik_require_method('GET');

try {
    $student = unitik_require_student();
    $pdo = db();

    $stmt = $pdo->prepare(
        'SELECT t.id AS ticket_id, t.event_id, t.ticket_hash AS ticket_code, t.scan_status AS is_scanned,
                t.tier_id, t.team_name, t.issued_at,
                tt.name AS tier_name, tt.price AS tier_price,
                e.title, e.description, e.event_date, e.event_kind,
                v.venue_name AS venue
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         LEFT JOIN venues v ON v.id = e.venue_id
         LEFT JOIN ticket_tiers tt ON tt.id = t.tier_id
         WHERE t.student_id = :sid_1 OR t.user_id = :sid_2
         ORDER BY e.event_date ASC NULLS LAST, t.issued_at DESC'
    );
    $stmt->execute([
        'sid_1' => $student['id'],
        'sid_2' => $student['id'],
    ]);

    $rows = [];
    $ticketIds = [];
    foreach ($stmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $rows[] = $row;
        $ticketIds[] = (string) $row['ticket_id'];
    }

    $entitlementsMap = unitik_fetch_entitlements_for_tickets($pdo, $ticketIds);

    $tickets = [];
    foreach ($rows as $row) {
        $tid = (string) $row['ticket_id'];
        $tickets[] = unitik_ticket_payload($row, $entitlementsMap[$tid] ?? []);
    }

    $waitlist = unitik_fetch_student_waitlist($pdo, $student['id']);

    unitik_json(200, [
        'ok' => true,
        'tickets' => $tickets,
        'waitlist' => $waitlist,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Tickets could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}