<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

$body = unitik_bootstrap();
unitik_require_method('POST');

$rawInput = isset($body['ticket_code']) && is_string($body['ticket_code'])
    ? $body['ticket_code']
    : '';
$parsed = unitik_parse_scan_token($rawInput);
$code = $parsed['ticket_code'];

$rawGate = isset($body['gate_identifier']) && is_string($body['gate_identifier'])
    ? trim($body['gate_identifier'])
    : 'main';
$gateIdentifier = $rawGate !== '' ? substr($rawGate, 0, 100) : 'main';

$checkpointEventId = null;
if (isset($body['checkpoint_event_id']) && is_string($body['checkpoint_event_id']) && trim($body['checkpoint_event_id']) !== '') {
    $candidate = strtolower(trim($body['checkpoint_event_id']));
    if (!unitik_is_uuid($candidate)) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid checkpoint event id.']);
    }
    $checkpointEventId = $candidate;
}

/**
 * Checks whether the signed-in user may scan passes for a given event row
 * (Super-Admin, owning Teacher-in-Charge, or any active member of the linked committee).
 *
 * @param array<string, mixed> $user
 * @param array<string, mixed> $eventRow
 */
function unitik_can_scan_event(PDO $pdo, array $user, array $eventRow): bool
{
    if (unitik_can_manage_event($user, (string) ($eventRow['organizer_id'] ?? ''))) {
        return true;
    }

    if ($user['role'] === 'student' && !empty($eventRow['committee_id'])) {
        $cmStmt = $pdo->prepare(
            "SELECT 1
             FROM committee_members cm
             JOIN committees c ON c.id = cm.committee_id
             WHERE cm.committee_id = :committee_id
               AND cm.student_id = :student_id
               AND cm.status = 'active'
               AND c.status = 'active'
             LIMIT 1"
        );
        $cmStmt->execute([
            'committee_id' => $eventRow['committee_id'],
            'student_id' => $user['id'],
        ]);
        return $cmStmt->fetch() !== false;
    }

    return false;
}

try {
    $user = unitik_require_user();
    $pdo = db();

    $checkpointRow = null;
    if ($checkpointEventId !== null) {
        $cpStmt = $pdo->prepare(
            'SELECT e.id, e.title, e.event_kind, e.parent_event_id, e.event_date,
                    e.organizer_id, e.committee_id, v.venue_name AS venue
             FROM events e
             LEFT JOIN venues v ON v.id = e.venue_id
             WHERE e.id = :id
             LIMIT 1'
        );
        $cpStmt->execute(['id' => $checkpointEventId]);
        $fetchedCp = $cpStmt->fetch();
        if ($fetchedCp === false) {
            unitik_json(404, ['ok' => false, 'error' => 'Selected checkpoint event was not found.']);
        }
        if (!unitik_can_scan_event($pdo, $user, $fetchedCp)) {
            unitik_json(403, [
                'ok' => false,
                'error' => 'You are not authorized to operate the scanner for "' . (string) $fetchedCp['title'] . '".',
            ]);
        }
        $checkpointRow = $fetchedCp;
    }

    $stmt = $pdo->prepare(
        'SELECT t.id AS ticket_id, t.event_id, t.ticket_hash AS ticket_code, t.scan_status AS is_scanned,
                t.tier_id, t.team_name, t.issued_at,
                tt.name AS tier_name, tt.price AS tier_price,
                e.title, e.description, e.event_date, e.organizer_id, e.committee_id, e.event_kind,
                v.venue_name AS venue,
                s.full_name AS holder_name, s.email AS holder_email, s.roll_number AS holder_roll_number
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         LEFT JOIN venues v ON v.id = e.venue_id
         LEFT JOIN ticket_tiers tt ON tt.id = t.tier_id
         LEFT JOIN students s ON s.id = t.student_id
         WHERE t.ticket_hash = :ticket_code
         LIMIT 1'
    );
    $stmt->execute(['ticket_code' => $code]);
    $row = $stmt->fetch();

    if ($row === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Ticket not found.']);
    }

    if (!unitik_can_scan_event($pdo, $user, $row)) {
        unitik_json(403, [
            'ok' => false,
            'error' => 'You can only scan tickets for events you published or events linked to your committee.',
        ]);
    }

    // Verify cryptographic HMAC-SHA256 signature (Master Passes are signed with their parent Fest ID)
    if ($parsed['is_signed']) {
        $sigOk = unitik_verify_ticket_signature(
            $code,
            (string) $row['event_id'],
            (string) $parsed['provided_sig']
        );
        if (!$sigOk) {
            $forgedLog = $pdo->prepare(
                'INSERT INTO gate_scan_logs (id, ticket_id, entitlement_id, scanned_at, gate_identifier, scan_result)
                 VALUES (gen_random_uuid(), :ticket_id, NULL, CURRENT_TIMESTAMP, :gate_identifier, :scan_result)'
            );
            $forgedLog->execute([
                'ticket_id' => $row['ticket_id'],
                'gate_identifier' => $gateIdentifier,
                'scan_result' => 'forged_signature',
            ]);

            unitik_emit_radar_telemetry([
                'type' => 'forged_signature',
                'ticket_code' => $code,
                'event_title' => $checkpointRow !== null ? (string) $checkpointRow['title'] : (string) ($row['title'] ?? 'Campus Event'),
                'tier_name' => (string) ($row['tier_name'] ?? 'General Admission'),
                'gate' => $gateIdentifier,
                'holder_name' => isset($row['holder_name']) ? (string) $row['holder_name'] : '',
                'signature_verified' => false,
                'recorded_at' => gmdate('c'),
            ]);

            unitik_json(403, [
                'ok' => false,
                'error' => 'Invalid QR cryptographic signature. Pass may be forged or tampered with.',
            ]);
        }
    }

    $ticketId = (string) $row['ticket_id'];
    $entitlementsMap = unitik_fetch_entitlements_for_tickets($pdo, [$ticketId]);
    $entitlements = $entitlementsMap[$ticketId] ?? [];
    $isMasterPass = ((string) ($row['event_kind'] ?? 'standalone')) === 'fest' || count($entitlements) > 0;

    // ------------------------------------------------------------------
    // BRANCH A: Standalone Event Pass
    // ------------------------------------------------------------------
    if (!$isMasterPass) {
        if ($checkpointRow !== null && strtolower((string) $checkpointRow['id']) !== strtolower((string) $row['event_id'])) {
            unitik_json(403, [
                'ok' => false,
                'error' => 'Wrong checkpoint: this pass is for "' . (string) $row['title'] . '", not "' . (string) $checkpointRow['title'] . '".',
            ]);
        }

        $claim = $pdo->prepare(
            'UPDATE tickets
             SET scan_status = TRUE
             WHERE id = :id AND scan_status = FALSE
             RETURNING id'
        );
        $claim->execute(['id' => $ticketId]);
        $claimed = $claim->fetch() !== false;

        $already = !$claimed;
        $scanResult = $claimed ? 'admitted' : 'duplicate';

        $log = $pdo->prepare(
            'INSERT INTO gate_scan_logs (id, ticket_id, entitlement_id, scanned_at, gate_identifier, scan_result)
             VALUES (gen_random_uuid(), :ticket_id, NULL, CURRENT_TIMESTAMP, :gate_identifier, :scan_result)'
        );
        $log->execute([
            'ticket_id' => $ticketId,
            'gate_identifier' => $gateIdentifier,
            'scan_result' => $scanResult,
        ]);

        unitik_emit_radar_telemetry([
            'type' => $scanResult,
            'ticket_code' => $code,
            'event_title' => (string) ($row['title'] ?? 'Campus Event'),
            'tier_name' => (string) ($row['tier_name'] ?? 'General Admission'),
            'gate' => $gateIdentifier,
            'holder_name' => isset($row['holder_name']) ? (string) $row['holder_name'] : '',
            'signature_verified' => $parsed['is_signed'],
            'recorded_at' => gmdate('c'),
        ]);

        $firstScannedAt = null;
        if ($already) {
            $prev = $pdo->prepare(
                'SELECT scanned_at
                 FROM gate_scan_logs
                 WHERE ticket_id = :ticket_id AND scan_result = :result
                 ORDER BY scanned_at ASC
                 LIMIT 1'
            );
            $prev->execute([
                'ticket_id' => $ticketId,
                'result' => 'admitted',
            ]);
            $prevRow = $prev->fetch();
            if (is_array($prevRow) && isset($prevRow['scanned_at']) && $prevRow['scanned_at'] !== null) {
                $firstScannedAt = (string) $prevRow['scanned_at'];
            }
        }

        $row['is_scanned'] = true;

        unitik_json(200, [
            'ok' => true,
            'already_scanned' => $already,
            'signature_verified' => $parsed['is_signed'],
            'first_scanned_at' => $firstScannedAt,
            'gate_identifier' => $gateIdentifier,
            'checkpoint_event_id' => (string) $row['event_id'],
            'checkpoint_title' => (string) $row['title'],
            'checkpoint_kind' => 'standalone',
            'checkpoint_tier_name' => isset($row['tier_name']) && $row['tier_name'] !== null
                ? (string) $row['tier_name']
                : 'General Admission',
            'team_name' => isset($row['team_name']) && $row['team_name'] !== null && $row['team_name'] !== ''
                ? (string) $row['team_name']
                : null,
            'holder_name' => isset($row['holder_name']) ? (string) $row['holder_name'] : null,
            'holder_email' => isset($row['holder_email']) ? (string) $row['holder_email'] : null,
            'holder_roll_number' => isset($row['holder_roll_number']) && $row['holder_roll_number'] !== null
                ? (string) $row['holder_roll_number']
                : null,
            'ticket' => unitik_ticket_payload($row, []),
        ]);
    }

    // ------------------------------------------------------------------
    // BRANCH B: Unified Master Fest Pass (Per-Checkpoint Entitlement Check)
    // ------------------------------------------------------------------
    if ($checkpointRow === null) {
        unitik_json(400, [
            'ok' => false,
            'error' => 'Master Fest Pass detected (' . (string) $row['title'] . '). Select your Active Checkpoint (Main Gate or Sub-Event) before scanning.',
        ]);
    }

    $festId = strtolower((string) $row['event_id']);
    $cpId = strtolower((string) $checkpointRow['id']);
    $cpParentId = isset($checkpointRow['parent_event_id']) && $checkpointRow['parent_event_id'] !== null
        ? strtolower((string) $checkpointRow['parent_event_id'])
        : '';

    $isFestMainGate = ($cpId === $festId);
    $isChildSubEvent = ($cpParentId !== '' && $cpParentId === $festId);

    if (!$isFestMainGate && !$isChildSubEvent) {
        unitik_json(403, [
            'ok' => false,
            'error' => 'Wrong fest: this Master Pass is for "' . (string) $row['title'] . '", not "' . (string) $checkpointRow['title'] . '".',
        ]);
    }

    $entStmt = $pdo->prepare(
        'SELECT te.id, te.team_name, te.is_auto_gate, te.scan_status, te.scanned_at, te.scanned_gate,
                tt.name AS tier_name
         FROM ticket_entitlements te
         LEFT JOIN ticket_tiers tt ON tt.id = te.tier_id
         WHERE te.ticket_id = :ticket_id AND te.event_id = :checkpoint_id
         LIMIT 1'
    );
    $entStmt->execute([
        'ticket_id' => $ticketId,
        'checkpoint_id' => $checkpointRow['id'],
    ]);
    $entRow = $entStmt->fetch();

    if ($entRow === false) {
        $denyLog = $pdo->prepare(
            'INSERT INTO gate_scan_logs (id, ticket_id, entitlement_id, scanned_at, gate_identifier, scan_result)
             VALUES (gen_random_uuid(), :ticket_id, NULL, CURRENT_TIMESTAMP, :gate_identifier, :scan_result)'
        );
        $denyLog->execute([
            'ticket_id' => $ticketId,
            'gate_identifier' => $gateIdentifier,
            'scan_result' => 'not_entitled',
        ]);

        unitik_emit_radar_telemetry([
            'type' => 'not_entitled',
            'ticket_code' => $code,
            'event_title' => $isFestMainGate
                ? (string) $row['title'] . ' · Main Gate'
                : (string) $row['title'] . ' · ' . (string) $checkpointRow['title'],
            'tier_name' => 'Not Registered',
            'gate' => $gateIdentifier,
            'holder_name' => isset($row['holder_name']) ? (string) $row['holder_name'] : '',
            'signature_verified' => $parsed['is_signed'],
            'recorded_at' => gmdate('c'),
        ]);

        unitik_json(403, [
            'ok' => false,
            'error' => 'Not registered: this ' . (string) $row['title'] . ' pass does not include "' . (string) $checkpointRow['title'] . '".',
        ]);
    }

    $entId = (string) $entRow['id'];
    $cpDisplayTitle = $isFestMainGate
        ? (string) $row['title'] . ' · Main Gate'
        : (string) $checkpointRow['title'];
    $cpTierName = isset($entRow['tier_name']) && $entRow['tier_name'] !== null && $entRow['tier_name'] !== ''
        ? (string) $entRow['tier_name']
        : (unitik_pg_bool($entRow['is_auto_gate'] ?? false) ? 'Complimentary Gate Pass' : 'General Admission');

    $claimEnt = $pdo->prepare(
        'UPDATE ticket_entitlements
         SET scan_status = TRUE,
             scanned_at = CURRENT_TIMESTAMP,
             scanned_gate = :gate_identifier
         WHERE id = :id AND scan_status = FALSE
         RETURNING id'
    );
    $claimEnt->execute([
        'id' => $entId,
        'gate_identifier' => $gateIdentifier,
    ]);
    $claimed = $claimEnt->fetch() !== false;

    $already = !$claimed;
    $scanResult = $claimed ? 'admitted' : 'duplicate';

    // Sync parent ticket.scan_status = TRUE once every unlocked entitlement has been redeemed
    if ($claimed) {
        $remStmt = $pdo->prepare(
            'SELECT COUNT(*) AS remaining
             FROM ticket_entitlements
             WHERE ticket_id = :ticket_id AND scan_status = FALSE'
        );
        $remStmt->execute(['ticket_id' => $ticketId]);
        $remainingCount = (int) (($remStmt->fetch()['remaining'] ?? 0));
        if ($remainingCount === 0) {
            $markAll = $pdo->prepare('UPDATE tickets SET scan_status = TRUE WHERE id = :id');
            $markAll->execute(['id' => $ticketId]);
        }
    }

    $logEnt = $pdo->prepare(
        'INSERT INTO gate_scan_logs (id, ticket_id, entitlement_id, scanned_at, gate_identifier, scan_result)
         VALUES (gen_random_uuid(), :ticket_id, :entitlement_id, CURRENT_TIMESTAMP, :gate_identifier, :scan_result)'
    );
    $logEnt->execute([
        'ticket_id' => $ticketId,
        'entitlement_id' => $entId,
        'gate_identifier' => $gateIdentifier,
        'scan_result' => $scanResult,
    ]);

    unitik_emit_radar_telemetry([
        'type' => $scanResult,
        'ticket_code' => $code,
        'event_title' => $isFestMainGate
            ? (string) $row['title'] . ' · Main Gate'
            : (string) $row['title'] . ' · ' . (string) $checkpointRow['title'],
        'tier_name' => $cpTierName,
        'gate' => $gateIdentifier,
        'holder_name' => isset($row['holder_name']) ? (string) $row['holder_name'] : '',
        'signature_verified' => $parsed['is_signed'],
        'recorded_at' => gmdate('c'),
    ]);

    $firstScannedAt = null;
    if ($already && isset($entRow['scanned_at']) && $entRow['scanned_at'] !== null) {
        $firstScannedAt = (string) $entRow['scanned_at'];
    }

    $freshEntMap = unitik_fetch_entitlements_for_tickets($pdo, [$ticketId]);
    $freshEntitlements = $freshEntMap[$ticketId] ?? [];

    unitik_json(200, [
        'ok' => true,
        'already_scanned' => $already,
        'signature_verified' => $parsed['is_signed'],
        'first_scanned_at' => $firstScannedAt,
        'gate_identifier' => $gateIdentifier,
        'checkpoint_event_id' => (string) $checkpointRow['id'],
        'checkpoint_title' => $cpDisplayTitle,
        'checkpoint_kind' => $isFestMainGate ? 'fest' : 'sub_event',
        'checkpoint_tier_name' => $cpTierName,
        'team_name' => isset($entRow['team_name']) && $entRow['team_name'] !== null && $entRow['team_name'] !== ''
            ? (string) $entRow['team_name']
            : null,
        'holder_name' => isset($row['holder_name']) ? (string) $row['holder_name'] : null,
        'holder_email' => isset($row['holder_email']) ? (string) $row['holder_email'] : null,
        'holder_roll_number' => isset($row['holder_roll_number']) && $row['holder_roll_number'] !== null
            ? (string) $row['holder_roll_number']
            : null,
        'ticket' => unitik_ticket_payload($row, $freshEntitlements),
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Ticket could not be scanned.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}