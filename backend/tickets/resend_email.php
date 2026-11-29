<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';
require_once __DIR__ . '/email_template.php';

$body = unitik_bootstrap();
unitik_require_method('POST');

$ticketCode = isset($body['ticket_code']) && is_string($body['ticket_code'])
    ? strtoupper(trim($body['ticket_code']))
    : '';
if ($ticketCode === '' || strlen($ticketCode) > 64 || preg_match('/^[0-9A-Z_-]{4,64}$/', $ticketCode) !== 1) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid ticket code is required.']);
}

try {
    $student = unitik_require_student();

    $stmt = db()->prepare(
        'SELECT t.event_id, t.ticket_hash AS ticket_code, t.scan_status AS is_scanned,
                t.tier_id, t.issued_at,
                tt.name AS tier_name, tt.price AS tier_price,
                e.title, e.description, e.event_date, v.venue_name AS venue
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         LEFT JOIN venues v ON v.id = e.venue_id
         LEFT JOIN ticket_tiers tt ON tt.id = t.tier_id
         WHERE t.ticket_hash = :ticket_code
           AND (t.student_id = :student_id OR t.user_id = :student_id)
         LIMIT 1'
    );
    $stmt->execute([
        'ticket_code' => $ticketCode,
        'student_id' => $student['id'],
    ]);
    $row = $stmt->fetch();

    if ($row === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Ticket not found in your wallet.']);
    }

    $ticketPayload = unitik_ticket_payload($row);
    $mailResult = unitik_send_ticket_email($student, $ticketPayload);

    if (!$mailResult['ok']) {
        unitik_json(502, [
            'ok' => false,
            'error' => $mailResult['error'] ?? 'Could not deliver pass email.',
        ]);
    }

    unitik_json(200, [
        'ok' => true,
        'message' => 'Signed pass emailed to ' . $student['email'] . '.',
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Could not load ticket for email delivery.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}