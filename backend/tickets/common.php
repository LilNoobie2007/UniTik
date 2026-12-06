<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/mailer.php';

function unitik_pg_bool(mixed $value): bool
{
    return $value === true || $value === 1 || $value === '1' || $value === 't' || $value === 'true';
}

function unitik_qr_secret(): string
{
    static $cached = null;
    if (is_string($cached) && $cached !== '') {
        return $cached;
    }

    $fromEnv = unitik_env('UNITIK_QR_SECRET');
    if ($fromEnv !== '') {
        $cached = $fromEnv;
        return $cached;
    }

    $cached = 'unitik-local-dev-hmac-secret-change-in-prod';
    return $cached;
}

function unitik_sign_ticket_token(string $ticketCode, string $eventId): string
{
    $code = strtoupper(trim($ticketCode));
    $eid = strtolower(trim($eventId));
    $message = 'UT1|' . $eid . '|' . $code;
    $mac = strtoupper(substr(hash_hmac('sha256', $message, unitik_qr_secret()), 0, 32));

    return 'UT1.' . $code . '.' . $mac;
}

/**
 * @return array{ticket_code: string, is_signed: bool, provided_sig: ?string}
 */
function unitik_parse_scan_token(string $rawInput): array
{
    $normalized = strtoupper(trim($rawInput));
    if ($normalized === '' || strlen($normalized) > 128) {
        unitik_json(400, ['ok' => false, 'error' => 'A valid ticket code or signed QR token is required.']);
    }

    if (str_starts_with($normalized, 'UT1.')) {
        $parts = explode('.', $normalized);
        if (
            count($parts) !== 3 ||
            preg_match('/^[0-9A-F]{8,64}$/', $parts[1]) !== 1 ||
            preg_match('/^[0-9A-F]{32}$/', $parts[2]) !== 1
        ) {
            unitik_json(400, ['ok' => false, 'error' => 'Malformed signed QR token.']);
        }

        return [
            'ticket_code' => $parts[1],
            'is_signed' => true,
            'provided_sig' => $parts[2],
        ];
    }

    if (strlen($normalized) > 64) {
        unitik_json(400, ['ok' => false, 'error' => 'Ticket code must be 64 characters or fewer.']);
    }

    return [
        'ticket_code' => $normalized,
        'is_signed' => false,
        'provided_sig' => null,
    ];
}

function unitik_verify_ticket_signature(string $ticketCode, string $eventId, string $providedSig): bool
{
    $expectedToken = unitik_sign_ticket_token($ticketCode, $eventId);
    $expectedParts = explode('.', $expectedToken);
    $expectedSig = $expectedParts[2] ?? '';

    return $expectedSig !== '' && hash_equals($expectedSig, strtoupper(trim($providedSig)));
}

/**
 * Fire-and-forget telemetry push to the GoLang Radar microservice.
 *
 * @param array<string, mixed> $event
 */
function unitik_emit_radar_telemetry(array $event): void
{
    $baseUrl = rtrim(unitik_env('UNITIK_RADAR_URL', 'http://127.0.0.1:8002'), '/');
    if ($baseUrl === '') {
        return;
    }

    $json = json_encode($event, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($json)) {
        return;
    }

    try {
        $context = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/json\r\nContent-Length: " . strlen($json) . "\r\n",
                'content' => $json,
                'timeout' => 0.35,
                'ignore_errors' => true,
            ],
        ]);
        @file_get_contents($baseUrl . '/ingest', false, $context);
    } catch (Throwable) {
        // Never block ticket booking or gate admission if Radar is offline
    }
}

/**
 * Batch-fetches all unlocked fest/sub-event entitlements attached to a list of Master Ticket IDs.
 *
 * @param list<string> $ticketIds
 * @return array<string, list<array<string, mixed>>>
 */
function unitik_fetch_entitlements_for_tickets(PDO $pdo, array $ticketIds): array
{
    if (count($ticketIds) === 0) {
        return [];
    }

    $placeholders = implode(', ', array_fill(0, count($ticketIds), '?'));
    $stmt = $pdo->prepare(
        "SELECT te.id, te.ticket_id, te.event_id, te.tier_id, te.team_name,
                te.is_auto_gate, te.scan_status, te.scanned_at, te.scanned_gate, te.granted_at,
                e.title, e.event_kind, e.event_date,
                v.venue_name AS venue,
                tt.name AS tier_name, tt.price AS tier_price
         FROM ticket_entitlements te
         JOIN events e ON e.id = te.event_id
         LEFT JOIN venues v ON v.id = e.venue_id
         LEFT JOIN ticket_tiers tt ON tt.id = te.tier_id
         WHERE te.ticket_id IN ({$placeholders})
         ORDER BY (CASE WHEN e.event_kind = 'fest' THEN 0 ELSE 1 END) ASC,
                  e.event_date ASC NULLS LAST,
                  te.granted_at ASC"
    );
    $stmt->execute(array_values($ticketIds));

    $byTicket = [];
    foreach ($stmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $tid = (string) $row['ticket_id'];
        $isAutoGate = unitik_pg_bool($row['is_auto_gate'] ?? false);
        $tierName = isset($row['tier_name']) && $row['tier_name'] !== null && $row['tier_name'] !== ''
            ? (string) $row['tier_name']
            : ($isAutoGate ? 'Complimentary Gate Pass' : 'General Admission');

        $byTicket[$tid][] = [
            'id' => (string) $row['id'],
            'event_id' => (string) $row['event_id'],
            'title' => (string) $row['title'],
            'event_kind' => isset($row['event_kind']) && $row['event_kind'] !== null
                ? (string) $row['event_kind']
                : 'sub_event',
            'event_date' => isset($row['event_date']) && $row['event_date'] !== null
                ? (string) $row['event_date']
                : '',
            'venue' => isset($row['venue']) && $row['venue'] !== null && $row['venue'] !== ''
                ? (string) $row['venue']
                : 'To be announced',
            'tier_id' => isset($row['tier_id']) && $row['tier_id'] !== null ? (string) $row['tier_id'] : null,
            'tier_name' => $tierName,
            'tier_price' => isset($row['tier_price']) && $row['tier_price'] !== null
                ? number_format((float) $row['tier_price'], 2, '.', '')
                : '0.00',
            'team_name' => isset($row['team_name']) && $row['team_name'] !== null && $row['team_name'] !== ''
                ? (string) $row['team_name']
                : null,
            'is_auto_gate' => $isAutoGate,
            'is_scanned' => unitik_pg_bool($row['scan_status'] ?? false),
            'scanned_at' => isset($row['scanned_at']) && $row['scanned_at'] !== null
                ? (string) $row['scanned_at']
                : null,
            'scanned_gate' => isset($row['scanned_gate']) && $row['scanned_gate'] !== null
                ? (string) $row['scanned_gate']
                : null,
            'granted_at' => isset($row['granted_at']) && $row['granted_at'] !== null
                ? (string) $row['granted_at']
                : null,
        ];
    }

    return $byTicket;
}

/**
 * @param array<string, mixed> $row
 * @param list<array<string, mixed>> $entitlements
 * @return array<string, mixed>
 */
function unitik_ticket_payload(array $row, array $entitlements = []): array
{
    $eventId = (string) $row['event_id'];
    $ticketCode = strtoupper((string) $row['ticket_code']);
    $eventKind = isset($row['event_kind']) && $row['event_kind'] !== null
        ? (string) $row['event_kind']
        : 'standalone';
    $isMasterPass = $eventKind === 'fest' || count($entitlements) > 0;

    $isScanned = unitik_pg_bool($row['is_scanned'] ?? false);
    if ($isMasterPass && count($entitlements) > 0) {
        $allScanned = true;
        foreach ($entitlements as $ent) {
            if (empty($ent['is_scanned'])) {
                $allScanned = false;
                break;
            }
        }
        $isScanned = $allScanned;
    }

    $tierName = isset($row['tier_name']) && $row['tier_name'] !== null && $row['tier_name'] !== ''
        ? (string) $row['tier_name']
        : ($isMasterPass ? 'Master Fest Pass' : 'General Admission');

    return [
        'event_id' => $eventId,
        'title' => (string) $row['title'],
        'description' => isset($row['description']) && $row['description'] !== null ? (string) $row['description'] : null,
        'event_date' => (string) $row['event_date'],
        'venue' => isset($row['venue']) && $row['venue'] !== null && $row['venue'] !== ''
            ? (string) $row['venue']
            : 'To be announced',
        'ticket_code' => $ticketCode,
        'qr_token' => unitik_sign_ticket_token($ticketCode, $eventId),
        'is_scanned' => $isScanned,
        'tier_id' => isset($row['tier_id']) && $row['tier_id'] !== null ? (string) $row['tier_id'] : null,
        'tier_name' => $tierName,
        'tier_price' => isset($row['tier_price']) && $row['tier_price'] !== null
            ? number_format((float) $row['tier_price'], 2, '.', '')
            : '0.00',
        'event_kind' => $eventKind,
        'is_master_pass' => $isMasterPass,
        'team_name' => isset($row['team_name']) && $row['team_name'] !== null && $row['team_name'] !== ''
            ? (string) $row['team_name']
            : null,
        'entitlements' => $entitlements,
        'issued_at' => isset($row['issued_at']) && $row['issued_at'] !== null ? (string) $row['issued_at'] : null,
    ];
}