<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/../core/ml_client.php';
require_once __DIR__ . '/common.php';
require_once __DIR__ . '/email_template.php';

$body = unitik_bootstrap();
unitik_require_method('POST');
unitik_rate_limit('book_ip', 30, 60);

$eventId = isset($body['event_id']) && is_string($body['event_id']) ? strtolower(trim($body['event_id'])) : '';
if (!unitik_is_uuid($eventId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid event id is required.']);
}

$tierId = isset($body['tier_id']) && is_string($body['tier_id']) && trim($body['tier_id']) !== ''
    ? strtolower(trim($body['tier_id']))
    : null;
if ($tierId !== null && !unitik_is_uuid($tierId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid ticket tier id is required.']);
}

$rawTeamName = isset($body['team_name']) && is_string($body['team_name'])
    ? trim($body['team_name'])
    : '';

// Optional client device fingerprint (body or X-Device-Fingerprint header)
$rawFingerprint = isset($body['device_fingerprint']) && is_string($body['device_fingerprint'])
    ? trim($body['device_fingerprint'])
    : (isset($_SERVER['HTTP_X_DEVICE_FINGERPRINT']) && is_string($_SERVER['HTTP_X_DEVICE_FINGERPRINT'])
        ? trim($_SERVER['HTTP_X_DEVICE_FINGERPRINT'])
        : '');
$deviceFingerprint = ($rawFingerprint !== '' && preg_match('/^[a-zA-Z0-9._-]{8,64}$/', $rawFingerprint) === 1)
    ? strtolower($rawFingerprint)
    : null;

$bookingDevice = unitik_detect_device_label(
    isset($_SERVER['HTTP_USER_AGENT']) && is_string($_SERVER['HTTP_USER_AGENT'])
        ? $_SERVER['HTTP_USER_AGENT']
        : null
);

function unitik_booking_ip(): string
{
    $xff = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? '';
    if (is_string($xff) && trim($xff) !== '') {
        $first = trim(explode(',', $xff)[0]);
        $first = preg_replace('/^::ffff:/i', '', $first) ?? $first;
        if (filter_var($first, FILTER_VALIDATE_IP) !== false) {
            return substr($first, 0, 64);
        }
    }

    return substr(unitik_client_ip(), 0, 64);
}

$bookingIp = unitik_booking_ip();

function unitik_tier_sold_count(PDO $pdo, string $tierId): int
{
    $stmt = $pdo->prepare(
        'SELECT (
            (SELECT COUNT(*) FROM tickets WHERE tier_id = :t1)
            +
            (SELECT COUNT(*) FROM ticket_entitlements WHERE tier_id = :t2)
         ) AS sold'
    );
    $stmt->execute(['t1' => $tierId, 't2' => $tierId]);
    $row = $stmt->fetch();

    return (int) ($row['sold'] ?? 0);
}

/**
 * Locks and returns the requested tier (or default first tier) for an event.
 *
 * @return array<string, mixed>|null
 */
function unitik_lock_event_tier(PDO $pdo, string $eventId, ?string $tierId): ?array
{
    if ($tierId !== null) {
        $stmt = $pdo->prepare(
            'SELECT id, name, price, capacity
             FROM ticket_tiers
             WHERE id = :tier_id AND event_id = :event_id
             FOR UPDATE'
        );
        $stmt->execute([
            'tier_id' => $tierId,
            'event_id' => $eventId,
        ]);
    } else {
        $stmt = $pdo->prepare(
            'SELECT id, name, price, capacity
             FROM ticket_tiers
             WHERE event_id = :event_id
             ORDER BY sort_order ASC, created_at ASC
             LIMIT 1
             FOR UPDATE'
        );
        $stmt->execute(['event_id' => $eventId]);
    }

    $row = $stmt->fetch();
    return $row === false ? null : $row;
}

/**
 * Inserts a new ticket row with device telemetry and retry on rare 16-hex code collision.
 */
function unitik_insert_ticket_row(
    PDO $pdo,
    string $eventId,
    ?string $tierId,
    string $studentId,
    ?string $teamName,
    string $bookingDevice,
    ?string $deviceFingerprint,
    string $bookingIp
): ?string {
    for ($attempt = 0; $attempt < 3; $attempt++) {
        $code = strtoupper(bin2hex(random_bytes(8)));
        $pdo->exec('SAVEPOINT unitik_ticket_insert');
        try {
            $insert = $pdo->prepare(
                'INSERT INTO tickets (
                    id, event_id, tier_id, student_id, user_id, team_name, ticket_hash,
                    scan_status, booking_device, device_fingerprint, booking_ip, issued_at
                 )
                 VALUES (
                    gen_random_uuid(), :event_id, :tier_id, :student_id, :user_id, :team_name, :ticket_hash,
                    FALSE, :booking_device, :device_fingerprint, :booking_ip, CURRENT_TIMESTAMP
                 )
                 RETURNING id'
            );
            $insert->execute([
                'event_id' => $eventId,
                'tier_id' => $tierId,
                'student_id' => $studentId,
                'user_id' => $studentId,
                'team_name' => $teamName,
                'ticket_hash' => $code,
                'booking_device' => $bookingDevice,
                'device_fingerprint' => $deviceFingerprint,
                'booking_ip' => $bookingIp,
            ]);
            $inserted = $insert->fetch();
            $pdo->exec('RELEASE SAVEPOINT unitik_ticket_insert');
            if (is_array($inserted) && isset($inserted['id'])) {
                return (string) $inserted['id'];
            }
            return null;
        } catch (PDOException $e) {
            $pdo->exec('ROLLBACK TO SAVEPOINT unitik_ticket_insert');
            if ((string) $e->getCode() !== '23505') {
                throw $e;
            }
        }
    }

    return null;
}

$pdo = null;

try {
    $student = unitik_require_student();
    unitik_rate_limit('book_student', 15, 60, $student['id']);

    $pdo = db();
    $pdo->beginTransaction();

    // Inspect event + parent Umbrella Fest committee links for PR blacklisting and locking
    $metaStmt = $pdo->prepare(
        'SELECT e.id, e.title, e.event_kind, e.parent_event_id, e.committee_id,
                pe.committee_id AS parent_committee_id,
                e.team_mode, e.team_min_size, e.team_max_size, e.max_tickets_per_user
         FROM events e
         LEFT JOIN events pe ON pe.id = e.parent_event_id
         WHERE e.id = :id
         LIMIT 1'
    );
    $metaStmt->execute(['id' => $eventId]);
    $meta = $metaStmt->fetch();
    if ($meta === false) {
        $pdo->rollBack();
        unitik_json(404, ['ok' => false, 'error' => 'Event not found.']);
    }

    // Hard 403 PR Blacklist Gate (checks event committee + parent fest committee)
    $committeeIds = [];
    if (!empty($meta['committee_id'])) {
        $committeeIds[] = strtolower((string) $meta['committee_id']);
    }
    if (!empty($meta['parent_committee_id'])) {
        $parentCid = strtolower((string) $meta['parent_committee_id']);
        if (!in_array($parentCid, $committeeIds, true)) {
            $committeeIds[] = $parentCid;
        }
    }

    if (count($committeeIds) > 0) {
        $cPlaceholders = implode(', ', array_fill(0, count($committeeIds), '?'));
        $blStmt = $pdo->prepare(
            "SELECT
                st.college_id,
                EXISTS (
                    SELECT 1
                    FROM committee_college_blacklist ccb
                    WHERE ccb.committee_id IN ({$cPlaceholders})
                      AND ccb.college_id = st.college_id
                ) AS is_blacklisted,
                EXISTS (
                    SELECT 1
                    FROM committee_college_blacklist ccb
                    WHERE ccb.committee_id IN ({$cPlaceholders})
                ) AS committee_has_blacklist
             FROM students st
             WHERE st.id = ?
             LIMIT 1"
        );
        $blStmt->execute(array_merge($committeeIds, $committeeIds, [$student['id']]));
        $blRow = $blStmt->fetch();

        if (is_array($blRow)) {
            if (unitik_to_bool($blRow['is_blacklisted'] ?? false)) {
                $pdo->rollBack();
                unitik_json(403, [
                    'ok' => false,
                    'error' => 'Registrations from your college are currently restricted for this event.',
                ]);
            }
            if (($blRow['college_id'] === null || $blRow['college_id'] === '')
                && unitik_to_bool($blRow['committee_has_blacklist'] ?? false)) {
                $pdo->rollBack();
                unitik_json(403, [
                    'ok' => false,
                    'error' => 'Confirm and lock your college on the Dashboard before booking tickets for this event.',
                ]);
            }
        }
    }

    $eventKind = (string) ($meta['event_kind'] ?? 'standalone');
    $parentEventId = isset($meta['parent_event_id']) && $meta['parent_event_id'] !== null && $meta['parent_event_id'] !== ''
        ? strtolower((string) $meta['parent_event_id'])
        : null;
    $teamMode = (string) ($meta['team_mode'] ?? 'solo');

    // Enforce team_name when the event requires team formation (Option A: per-student with shared team name)
    $cleanTeamName = null;
    if ($teamMode === 'team') {
        $teamLen = function_exists('mb_strlen') ? mb_strlen($rawTeamName) : strlen($rawTeamName);
        if ($teamLen < 2 || $teamLen > 100) {
            $pdo->rollBack();
            unitik_json(400, [
                'ok' => false,
                'error' => 'Enter your team name (2–100 characters) to register for this team event.',
            ]);
        }
        $cleanTeamName = $rawTeamName;
    }

    // Lock involved event row(s) in deterministic UUID order to prevent deadlocks
    $lockIds = [$eventId];
    if ($eventKind === 'sub_event' && $parentEventId !== null) {
        $lockIds[] = $parentEventId;
    }
    sort($lockIds);
    $lockPlaceholders = implode(', ', array_fill(0, count($lockIds), '?'));
    $lockEvents = $pdo->prepare(
        "SELECT id, title, event_kind, parent_event_id, max_tickets_per_user
         FROM events
         WHERE id IN ({$lockPlaceholders})
         ORDER BY id ASC
         FOR UPDATE"
    );
    $lockEvents->execute($lockIds);
    $lockedEvents = [];
    foreach ($lockEvents->fetchAll() as $eRow) {
        if (is_array($eRow)) {
            $lockedEvents[strtolower((string) $eRow['id'])] = $eRow;
        }
    }

    if (!isset($lockedEvents[$eventId])) {
        $pdo->rollBack();
        unitik_json(404, ['ok' => false, 'error' => 'Event not found.']);
    }

    $tierRow = unitik_lock_event_tier($pdo, $eventId, $tierId);
    if ($tierRow === false || $tierRow === null) {
        $pdo->rollBack();
        unitik_json(404, ['ok' => false, 'error' => 'Ticket tier not found for this event.']);
    }

    $lockedTierId = (string) $tierRow['id'];
    $tierCapacity = (int) $tierRow['capacity'];
    $soldCount = unitik_tier_sold_count($pdo, $lockedTierId);

    if ($soldCount >= $tierCapacity) {
        $pdo->rollBack();
        unitik_json(409, [
            'ok' => false,
            'error' => (string) $tierRow['name'] . ' is sold out.',
        ]);
    }

    $ticketId = null;
    $passMerged = false;
    $autoGateAdded = false;
    $autoGateTierPayload = null;
    $heldCount = 0;
    $maxPerUser = 1;

    if ($eventKind === 'standalone') {
        $maxPerUser = max(1, (int) ($lockedEvents[$eventId]['max_tickets_per_user'] ?? 5));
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
        $heldCount = (int) (($heldStmt->fetch()['held'] ?? 0));

        if ($heldCount >= $maxPerUser) {
            $pdo->rollBack();
            unitik_json(409, [
                'ok' => false,
                'error' => 'You have reached the maximum of ' . $maxPerUser . ' ticket(s) for this event.',
            ]);
        }

        $ticketId = unitik_insert_ticket_row(
            $pdo,
            $eventId,
            $lockedTierId,
            $student['id'],
            $cleanTeamName,
            $bookingDevice,
            $deviceFingerprint,
            $bookingIp
        );
        if ($ticketId === null) {
            $pdo->rollBack();
            unitik_json(500, ['ok' => false, 'error' => 'Ticket could not be booked.']);
        }
    } else {
        // Umbrella Fest or Sub-Event: 1 Master QR Pass per student per Fest
        $festId = $eventKind === 'fest' ? $eventId : $parentEventId;
        if ($festId === null || !isset($lockedEvents[$festId])) {
            $pdo->rollBack();
            unitik_json(404, ['ok' => false, 'error' => 'Parent Umbrella Fest was not found.']);
        }

        $masterStmt = $pdo->prepare(
            'SELECT id
             FROM tickets
             WHERE event_id = :fest_id AND (student_id = :sid_1 OR user_id = :sid_2)
             ORDER BY issued_at ASC
             LIMIT 1
             FOR UPDATE'
        );
        $masterStmt->execute([
            'fest_id' => $festId,
            'sid_1' => $student['id'],
            'sid_2' => $student['id'],
        ]);
        $masterRow = $masterStmt->fetch();

        if (is_array($masterRow) && isset($masterRow['id'])) {
            $ticketId = (string) $masterRow['id'];
            $passMerged = true;
        } else {
            $ticketId = unitik_insert_ticket_row(
                $pdo,
                $festId,
                null,
                $student['id'],
                null,
                $bookingDevice,
                $deviceFingerprint,
                $bookingIp
            );
            if ($ticketId === null) {
                $pdo->rollBack();
                unitik_json(500, ['ok' => false, 'error' => 'Master Fest Pass could not be created.']);
            }
        }

        $dupStmt = $pdo->prepare(
            'SELECT id FROM ticket_entitlements WHERE ticket_id = :ticket_id AND event_id = :event_id LIMIT 1'
        );
        $dupStmt->execute([
            'ticket_id' => $ticketId,
            'event_id' => $eventId,
        ]);
        if ($dupStmt->fetch() !== false) {
            $pdo->rollBack();
            unitik_json(409, [
                'ok' => false,
                'error' => 'You are already registered for ' . (string) $meta['title'] . ' on your Master Fest QR.',
            ]);
        }

        if ($eventKind === 'sub_event') {
            $gateCheck = $pdo->prepare(
                'SELECT id FROM ticket_entitlements WHERE ticket_id = :ticket_id AND event_id = :fest_id LIMIT 1'
            );
            $gateCheck->execute([
                'ticket_id' => $ticketId,
                'fest_id' => $festId,
            ]);

            if ($gateCheck->fetch() === false) {
                $freeGateStmt = $pdo->prepare(
                    'SELECT id, name, price, capacity
                     FROM ticket_tiers
                     WHERE event_id = :fest_id AND price = 0
                     ORDER BY sort_order ASC, created_at ASC
                     LIMIT 1
                     FOR UPDATE'
                );
                $freeGateStmt->execute(['fest_id' => $festId]);
                $freeGateRow = $freeGateStmt->fetch();

                $autoGateTierId = null;
                if (is_array($freeGateRow)) {
                    $gateTierCap = (int) $freeGateRow['capacity'];
                    $gateTierSold = unitik_tier_sold_count($pdo, (string) $freeGateRow['id']);
                    if ($gateTierSold < $gateTierCap) {
                        $autoGateTierId = (string) $freeGateRow['id'];
                        $autoGateTierPayload = [
                            'event_id' => $festId,
                            'id' => $autoGateTierId,
                            'name' => (string) $freeGateRow['name'],
                            'price' => '0.00',
                            'capacity' => $gateTierCap,
                            'sold' => $gateTierSold + 1,
                            'remaining' => max(0, $gateTierCap - ($gateTierSold + 1)),
                        ];
                    }
                }

                $insGate = $pdo->prepare(
                    'INSERT INTO ticket_entitlements (
                        id, ticket_id, event_id, tier_id, team_name, is_auto_gate, scan_status, granted_at
                     )
                     VALUES (
                        gen_random_uuid(), :ticket_id, :event_id, :tier_id, NULL, TRUE, FALSE, CURRENT_TIMESTAMP
                     )'
                );
                $insGate->execute([
                    'ticket_id' => $ticketId,
                    'event_id' => $festId,
                    'tier_id' => $autoGateTierId,
                ]);
                $autoGateAdded = true;
            }
        }

        $insEnt = $pdo->prepare(
            'INSERT INTO ticket_entitlements (
                id, ticket_id, event_id, tier_id, team_name, is_auto_gate, scan_status, granted_at
             )
             VALUES (
                gen_random_uuid(), :ticket_id, :event_id, :tier_id, :team_name, FALSE, FALSE, CURRENT_TIMESTAMP
             )'
        );
        $insEnt->execute([
            'ticket_id' => $ticketId,
            'event_id' => $eventId,
            'tier_id' => $lockedTierId,
            'team_name' => $cleanTeamName,
        ]);

        $reactivate = $pdo->prepare(
            'UPDATE tickets
             SET scan_status = FALSE,
                 booking_device = COALESCE(NULLIF(:booking_device, \'\'), booking_device),
                 device_fingerprint = COALESCE(:device_fingerprint, device_fingerprint),
                 booking_ip = COALESCE(NULLIF(:booking_ip, \'\'), booking_ip)
             WHERE id = :id'
        );
        $reactivate->execute([
            'booking_device' => $bookingDevice,
            'device_fingerprint' => $deviceFingerprint,
            'booking_ip' => $bookingIp,
            'id' => $ticketId,
        ]);
    }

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
         WHERE t.id = :id
         LIMIT 1'
    );
    $stmt->execute(['id' => $ticketId]);
    $row = $stmt->fetch();

    if ($row === false) {
        $pdo->rollBack();
        unitik_json(500, ['ok' => false, 'error' => 'Ticket could not be booked.']);
    }

    $entitlementsMap = unitik_fetch_entitlements_for_tickets($pdo, [$ticketId]);

    $pdo->commit();

    // Post-commit ML fraud & scalping risk scoring (never holds DB row locks or blocks checkout)
    $riskScore = 0.0;
    $riskLevel = 'low';
    try {
        $sameDeviceAccounts = 1;
        if ($deviceFingerprint !== null) {
            $devStmt = $pdo->prepare(
                "SELECT COUNT(DISTINCT COALESCE(student_id, user_id)) AS cnt
                 FROM tickets
                 WHERE device_fingerprint = :fp
                   AND issued_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'"
            );
            $devStmt->execute(['fp' => $deviceFingerprint]);
            $sameDeviceAccounts = max(1, (int) ($devStmt->fetch()['cnt'] ?? 1));
        }

        $velStmt = $pdo->prepare(
            "SELECT
                (
                    SELECT COUNT(*)
                    FROM tickets t
                    JOIN events e ON e.id = t.event_id
                    WHERE COALESCE(e.event_kind, 'standalone') = 'standalone'
                      AND (t.student_id = :sid_1 OR t.user_id = :sid_2)
                      AND t.issued_at >= CURRENT_TIMESTAMP - INTERVAL '5 minutes'
                ) + (
                    SELECT COUNT(*)
                    FROM ticket_entitlements te
                    JOIN tickets t ON t.id = te.ticket_id
                    WHERE (t.student_id = :sid_3 OR t.user_id = :sid_4)
                      AND te.is_auto_gate = FALSE
                      AND te.granted_at >= CURRENT_TIMESTAMP - INTERVAL '5 minutes'
                ) AS b5m,
                (
                    SELECT COUNT(*)
                    FROM tickets t
                    JOIN events e ON e.id = t.event_id
                    WHERE COALESCE(e.event_kind, 'standalone') = 'standalone'
                      AND (t.student_id = :sid_5 OR t.user_id = :sid_6)
                      AND t.issued_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'
                ) + (
                    SELECT COUNT(*)
                    FROM ticket_entitlements te
                    JOIN tickets t ON t.id = te.ticket_id
                    WHERE (t.student_id = :sid_7 OR t.user_id = :sid_8)
                      AND te.is_auto_gate = FALSE
                      AND te.granted_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'
                ) AS b1h"
        );
        $velStmt->execute([
            'sid_1' => $student['id'],
            'sid_2' => $student['id'],
            'sid_3' => $student['id'],
            'sid_4' => $student['id'],
            'sid_5' => $student['id'],
            'sid_6' => $student['id'],
            'sid_7' => $student['id'],
            'sid_8' => $student['id'],
        ]);
        $velRow = $velStmt->fetch();
        $bookings5m = max(1, (int) ($velRow['b5m'] ?? 1));
        $bookings1h = max(1, (int) ($velRow['b1h'] ?? 1));

        $ipStmt = $pdo->prepare(
            "SELECT COUNT(DISTINCT COALESCE(student_id, user_id)) AS cnt
             FROM tickets
             WHERE booking_ip = :ip
               AND issued_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'"
        );
        $ipStmt->execute(['ip' => $bookingIp]);
        $ipCluster = max(1, (int) ($ipStmt->fetch()['cnt'] ?? 1));

        $accountAgeHours = 72.0;
        if (!empty($student['created_at'])) {
            $createdTs = strtotime((string) $student['created_at']);
            if ($createdTs !== false) {
                $accountAgeHours = max(0.0, (time() - $createdTs) / 3600.0);
            }
        }

        $mlRisk = unitik_ml_score_booking([
            'same_device_accounts' => $sameDeviceAccounts,
            'bookings_last_5m' => $bookings5m,
            'bookings_last_1h' => $bookings1h,
            'ip_account_cluster' => $ipCluster,
            'account_age_hours' => round($accountAgeHours, 2),
            'is_verified' => (bool) ($student['is_verified'] ?? false),
            'quantity' => $eventKind === 'standalone' ? ($heldCount + 1) : 1,
            'max_per_user' => $maxPerUser,
            'ticket_price' => (float) $tierRow['price'],
        ]);

        $riskScore = (float) $mlRisk['fraud_risk_score'];
        $riskLevel = (string) $mlRisk['risk_level'];
        $flagsJson = json_encode($mlRisk['flags'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($flagsJson === false) {
            $flagsJson = '[]';
        }

        if ($passMerged) {
            $updRisk = $pdo->prepare(
                'UPDATE tickets
                 SET fraud_risk_score = GREATEST(COALESCE(fraud_risk_score, 0.00), :score_1),
                     fraud_flags = CASE
                         WHEN :score_2 >= COALESCE(fraud_risk_score, 0.00) THEN CAST(:flags AS jsonb)
                         ELSE fraud_flags
                     END
                 WHERE id = :id'
            );
            $updRisk->execute([
                'score_1' => $riskScore,
                'score_2' => $riskScore,
                'flags' => $flagsJson,
                'id' => $ticketId,
            ]);
        } else {
            $updRisk = $pdo->prepare(
                'UPDATE tickets
                 SET fraud_risk_score = :score,
                     fraud_flags = CAST(:flags AS jsonb)
                 WHERE id = :id'
            );
            $updRisk->execute([
                'score' => $riskScore,
                'flags' => $flagsJson,
                'id' => $ticketId,
            ]);
        }
    } catch (Throwable) {
        // Never fail a committed booking if risk telemetry encounters a transient issue
    }

    $ticketPayload = unitik_ticket_payload($row, $entitlementsMap[$ticketId] ?? []);

    unitik_emit_radar_telemetry([
        'type' => 'booked',
        'ticket_code' => $ticketPayload['ticket_code'],
        'event_title' => (string) $meta['title'],
        'tier_name' => (string) $tierRow['name'],
        'gate' => 'wallet',
        'holder_name' => $student['full_name'],
        'signature_verified' => true,
        'booking_device' => $bookingDevice,
        'fraud_risk_score' => $riskScore,
        'risk_level' => $riskLevel,
        'recorded_at' => gmdate('c'),
    ]);

    $mailResult = unitik_send_ticket_email($student, $ticketPayload);
    $nextSold = $soldCount + 1;

    unitik_json(201, [
        'ok' => true,
        'ticket' => $ticketPayload,
        'pass_merged' => $passMerged,
        'auto_gate_added' => $autoGateAdded,
        'booked_event_id' => $eventId,
        'email_sent' => $mailResult['ok'],
        'email_error' => $mailResult['error'],
        'tier' => [
            'id' => $lockedTierId,
            'name' => (string) $tierRow['name'],
            'price' => number_format((float) $tierRow['price'], 2, '.', ''),
            'capacity' => $tierCapacity,
            'sold' => $nextSold,
            'remaining' => max(0, $tierCapacity - $nextSold),
        ],
        'gate_tier' => $autoGateTierPayload,
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Ticket could not be booked.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}