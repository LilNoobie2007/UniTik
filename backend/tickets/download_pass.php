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
 * Upgraded PHP GD fallback stub compositor when the Python Engine worker is offline.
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

    $w = 1040;
    $h = 400;
    $canvas = imagecreatetruecolor($w, $h);
    if ($canvas === false) {
        imagedestroy($qrImg);
        return $qrPng;
    }

    $paper = imagecolorallocate($canvas, 246, 244, 239);
    $white = imagecolorallocate($canvas, 255, 255, 255);
    $ink = imagecolorallocate($canvas, 17, 17, 17);
    $muted = imagecolorallocate($canvas, 90, 87, 81);
    $line = imagecolorallocate($canvas, 214, 209, 199);
    $accent = imagecolorallocate($canvas, 230, 59, 25);
    $stamp = imagecolorallocate($canvas, 21, 128, 61);

    imagefill($canvas, 0, 0, $paper);

    // Offset ink drop shadow + main ticket card
    imagefilledrectangle($canvas, 16, 16, $w - 8, $h - 8, $ink);
    imagefilledrectangle($canvas, 10, 10, $w - 14, $h - 14, $white);
    imagerectangle($canvas, 10, 10, $w - 14, $h - 14, $ink);
    imagerectangle($canvas, 11, 11, $w - 15, $h - 15, $ink);

    // Left ink date spine
    imagefilledrectangle($canvas, 10, 10, 142, $h - 14, $ink);

    $rawDate = (string) ($payload['event_date'] ?? '');
    $ts = strtotime($rawDate);
    $month = $ts !== false ? strtoupper(date('M', $ts)) : 'TBA';
    $day = $ts !== false ? date('d', $ts) : '--';
    $timeStr = $ts !== false ? date('g:i A', $ts) : 'GATE';
    $whenStr = $ts !== false ? date('D, d M Y · g:i A', $ts) : 'Date to be announced';

    imagestring($canvas, 4, 58, 92, $month, $paper);
    imagestring($canvas, 5, 64, 152, $day, $white);
    imagestring($canvas, 3, 44, 216, $timeStr, $accent);
    imagestring($canvas, 2, 46, $h - 46, 'UNITIK', $muted);

    // Perforated vertical divider + semicircular notches
    $stubX = 724;
    for ($y = 26; $y < $h - 26; $y += 14) {
        imageline($canvas, $stubX, $y, $stubX, min($y + 7, $h - 26), $line);
        imageline($canvas, $stubX + 1, $y, $stubX + 1, min($y + 7, $h - 26), $line);
    }
    imagefilledarc($canvas, $stubX, 10, 26, 26, 0, 180, $paper, IMG_ARC_PIE);
    imagearc($canvas, $stubX, 10, 26, 26, 0, 180, $ink);
    imagefilledarc($canvas, $stubX, $h - 14, 26, 26, 180, 360, $paper, IMG_ARC_PIE);
    imagearc($canvas, $stubX, $h - 14, 26, 26, 180, 360, $ink);

    // Header + status badge
    $isMaster = !empty($payload['is_master_pass']);
    $tierLabel = $isMaster
        ? 'MASTER FEST PASS'
        : strtoupper((string) ($payload['tier_name'] ?? 'General Admission'));
    $header = 'UNITIK PASS  ·  ' . substr($tierLabel, 0, 32);
    imagestring($canvas, 3, 170, 34, $header, $muted);

    $isScanned = !empty($payload['is_scanned']);
    $badgeText = $isScanned ? 'CHECKED IN' : 'CONFIRMED';
    $badgeCol = $isScanned ? $accent : $stamp;
    imagerectangle($canvas, $stubX - 118, 28, $stubX - 20, 54, $badgeCol);
    imagestring($canvas, 3, $stubX - 104, 34, $badgeText, $badgeCol);

    // Main body metadata
    $title = substr((string) ($payload['title'] ?? 'Campus Event'), 0, 44);
    $holder = substr((string) ($payload['holder_name'] ?? 'Verified Student'), 0, 40);
    $venue = substr((string) ($payload['venue'] ?? 'TBA'), 0, 42);
    $code = (string) ($payload['ticket_code'] ?? '');

    imagestring($canvas, 5, 170, 82, $title, $ink);
    imagestring($canvas, 3, 170, 138, 'HOLDER:  ' . $holder, $ink);
    imagestring($canvas, 3, 170, 168, 'VENUE:   ' . $venue, $muted);
    imagestring($canvas, 3, 170, 198, 'WHEN:    ' . $whenStr, $muted);

    if ($isMaster && !empty($payload['entitlements']) && is_array($payload['entitlements'])) {
        $labels = [];
        foreach ($payload['entitlements'] as $ent) {
            if (!is_array($ent)) {
                continue;
            }
            $labels[] = (($ent['event_kind'] ?? '') === 'fest')
                ? 'Main Gate'
                : (string) ($ent['title'] ?? 'Event');
        }
        $entLine = 'INCLUDES: ' . substr(implode(' · ', $labels), 0, 52);
        imagestring($canvas, 3, 170, 236, $entLine, $stamp);
    } elseif (!empty($payload['team_name'])) {
        imagestring($canvas, 3, 170, 236, 'TEAM:    ' . substr((string) $payload['team_name'], 0, 40), $accent);
    }

    imageline($canvas, 170, 290, $stubX - 24, 290, $line);
    imagestring($canvas, 3, 170, 310, 'CRYPTOGRAPHICALLY SIGNED  ·  HMAC-SHA256', $stamp);
    imagestring($canvas, 2, 170, 336, 'Start Python Engine (:8001) for full high-DPI typography.', $muted);

    // Right QR stub
    $qrSize = 216;
    $qrX = $stubX + (int) (($w - 14 - $stubX - $qrSize) / 2);
    $qrY = 38;
    imagerectangle($canvas, $qrX - 6, $qrY - 6, $qrX + $qrSize + 6, $qrY + $qrSize + 6, $ink);
    imagecopyresampled($canvas, $qrImg, $qrX, $qrY, 0, 0, $qrSize, $qrSize, imagesx($qrImg), imagesy($qrImg));

    imagestring($canvas, 2, $qrX + 46, $qrY + $qrSize + 18, 'MANUAL PASS CODE', $muted);
    imagestring($canvas, 4, $qrX + 26, $qrY + $qrSize + 40, $code, $ink);
    imagestring($canvas, 3, $qrX + 68, $qrY + $qrSize + 72, $isMaster ? 'MASTER QR' : 'ADMIT ONE', $accent);

    ob_start();
    imagepng($canvas);
    $out = ob_get_clean();

    imagedestroy($qrImg);
    imagedestroy($canvas);

    return is_string($out) && $out !== '' ? $out : $qrPng;
}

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
         WHERE t.ticket_hash = :ticket_code
           AND (t.student_id = :sid_1 OR t.user_id = :sid_2)
         LIMIT 1'
    );
    $stmt->execute([
        'ticket_code' => $ticketCode,
        'sid_1' => $student['id'],
        'sid_2' => $student['id'],
    ]);
    $row = $stmt->fetch();

    if ($row === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Ticket not found in your wallet.']);
    }

    $ticketId = (string) $row['ticket_id'];
    $entitlementsMap = unitik_fetch_entitlements_for_tickets($pdo, [$ticketId]);
    $payload = unitik_ticket_payload($row, $entitlementsMap[$ticketId] ?? []);
    $payload['holder_name'] = $student['full_name'];
    $payload['holder_email'] = $student['email'];
    $payload['holder_roll_number'] = $student['roll_number'] ?? null;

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