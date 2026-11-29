<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/../core/mailer.php';
require_once __DIR__ . '/common.php';
require_once __DIR__ . '/email_template.php';

unitik_apply_cors();
unitik_handle_preflight();
unitik_require_method('GET');

$ticketCode = isset($_GET['ticket_code']) && is_string($_GET['ticket_code'])
    ? strtoupper(trim($_GET['ticket_code']))
    : '';
if ($ticketCode === '' || strlen($ticketCode) > 64 || preg_match('/^[0-9A-Z_-]{4,64}$/', $ticketCode) !== 1) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid ticket code is required.']);
}

/**
 * Calls the Python Engine microservice to render a branded PNG ticket stub.
 */
function unitik_render_via_python_engine(array $payload): ?string
{
    $baseUrl = rtrim(unitik_env('UNITIK_ENGINE_URL', 'http://127.0.0.1:8001'), '/');
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($json)) {
        return null;
    }

    $context = stream_context_create([
        'http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/json\r\nAccept: image/png\r\nContent-Length: " . strlen($json) . "\r\n",
            'content' => $json,
            'timeout' => 4.0,
            'ignore_errors' => true,
        ],
    ]);

    $result = @file_get_contents($baseUrl . '/render-pass', false, $context);
    if (!is_string($result) || strlen($result) < 8) {
        return null;
    }

    // Verify PNG magic bytes (\x89PNG\r\n\x1a\n)
    if (!str_starts_with($result, "\x89PNG\r\n\x1a\n")) {
        return null;
    }

    return $result;
}

/**
 * PHP GD fallback stub compositor when the Python Engine worker is offline.
 */
function unitik_render_php_fallback(array $payload): ?string
{
    $qrPayload = (string) ($payload['qr_token'] ?? $payload['ticket_code'] ?? '');
    $qrPng = unitik_generate_qr_png($qrPayload);
    if ($qrPng === null) {
        return null;
    }

    if (!function_exists('imagecreatetruecolor') || !function_exists('imagecreatefromstring')) {
        return $qrPng;
    }

    $qrImg = @imagecreatefromstring($qrPng);
    if ($qrImg === false) {
        return $qrPng;
    }

    $w = 880;
    $h = 340;
    $canvas = imagecreatetruecolor($w, $h);
    if ($canvas === false) {
        imagedestroy($qrImg);
        return $qrPng;
    }

    $paper = imagecolorallocate($canvas, 246, 244, 239);
    $white = imagecolorallocate($canvas, 255, 255, 255);
    $ink = imagecolorallocate($canvas, 17, 17, 17);
    $muted = imagecolorallocate($canvas, 90, 87, 81);
    $accent = imagecolorallocate($canvas, 230, 59, 25);

    imagefill($canvas, 0, 0, $paper);
    imagefilledrectangle($canvas, 8, 8, $w - 9, $h - 9, $white);
    imagerectangle($canvas, 8, 8, $w - 9, $h - 9, $ink);
    imagefilledrectangle($canvas, 8, 8, 118, $h - 9, $ink);

    imagestring($canvas, 4, 28, 136, 'UNITIK', $white);
    imagestring($canvas, 3, 28, 166, 'ADMIT 1', $accent);

    $title = substr((string) ($payload['title'] ?? 'Campus Event'), 0, 38);
    $tier = substr(strtoupper((string) ($payload['tier_name'] ?? 'General Admission')), 0, 38);
    $holder = 'Holder: ' . substr((string) ($payload['holder_name'] ?? 'Student'), 0, 34);
    $venue = 'Venue: ' . substr((string) ($payload['venue'] ?? 'TBA'), 0, 35);
    $code = (string) ($payload['ticket_code'] ?? '');

    imagestring($canvas, 3, 144, 34, $tier, $muted);
    imagestring($canvas, 5, 144, 68, $title, $ink);
    imagestring($canvas, 4, 144, 124, $holder, $ink);
    imagestring($canvas, 4, 144, 154, $venue, $ink);
    imagestring($canvas, 3, 144, 268, 'HMAC-SHA256 SIGNED PASS', $muted);

    $qrSize = 210;
    $qrX = $w - $qrSize - 36;
    $qrY = 32;
    imagerectangle($canvas, $qrX - 4, $qrY - 4, $qrX + $qrSize + 4, $qrY + $qrSize + 4, $ink);
    imagecopyresampled($canvas, $qrImg, $qrX, $qrY, 0, 0, $qrSize, $qrSize, imagesx($qrImg), imagesy($qrImg));
    imagestring($canvas, 4, $qrX + 26, $qrY + $qrSize + 18, $code, $ink);

    ob_start();
    imagepng($canvas);
    $out = ob_get_clean();

    imagedestroy($qrImg);
    imagedestroy($canvas);

    return is_string($out) && $out !== '' ? $out : $qrPng;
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

    $payload = unitik_ticket_payload($row);
    $payload['holder_name'] = $student['full_name'];
    $payload['holder_email'] = $student['email'];

    $renderer = 'python-engine';
    $pngBytes = unitik_render_via_python_engine($payload);
    if ($pngBytes === null) {
        $renderer = 'php-fallback';
        $pngBytes = unitik_render_php_fallback($payload);
    }

    if ($pngBytes === null) {
        unitik_json(500, ['ok' => false, 'error' => 'Pass stub image could not be generated.']);
    }

    if (!headers_sent()) {
        header('Content-Type: image/png');
        header('Content-Length: ' . strlen($pngBytes));
        header('Content-Disposition: attachment; filename="UniTik-Pass-' . $ticketCode . '.png"');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        header('X-Pass-Renderer: ' . $renderer);
        header('Access-Control-Expose-Headers: Content-Disposition, X-Pass-Renderer');
    }

    http_response_code(200);
    echo $pngBytes;
    exit;
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Could not load ticket for download.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}