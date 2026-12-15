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
 * Counts currently occupied seats across standalone tickets and Master Fest entitlements for a tier.
 */
function unitik_count_tier_sold(PDO $pdo, string $tierId): int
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
 * Inserts a new ticket row with retry on rare 16-hex code collision.
 */
function unitik_create_ticket_row(
    PDO $pdo,
    string $eventId,
    ?string $tierId,
    string $studentId,
    ?string $teamName
): ?string {
    for ($attempt = 0; $attempt < 3; $attempt++) {
        $code = strtoupper(bin2hex(random_bytes(8)));
        $pdo->exec('SAVEPOINT unitik_ticket_create');
        try {
            $insert = $pdo->prepare(
                'INSERT INTO tickets (
                    id, event_id, tier_id, student_id, user_id, team_name, ticket_hash, scan_status, issued_at
                 )
                 VALUES (
                    gen_random_uuid(), :event_id, :tier_id, :student_id, :user_id, :team_name, :ticket_hash, FALSE, CURRENT_TIMESTAMP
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
            ]);
            $inserted = $insert->fetch();
            $pdo->exec('RELEASE SAVEPOINT unitik_ticket_create');
            if (is_array($inserted) && isset($inserted['id'])) {
                return (string) $inserted['id'];
            }
            return null;
        } catch (PDOException $e) {
            $pdo->exec('ROLLBACK TO SAVEPOINT unitik_ticket_create');
            if ((string) $e->getCode() !== '23505') {
                throw $e;
            }
        }
    }

    return null;
}

/**
 * Enforces PR college blacklisting across an event's committee and its parent fest committee.
 *
 * @param list<string> $committeeIds
 * @return array{allowed: bool, error: ?string}
 */
function unitik_check_pr_blacklist_for_student(PDO $pdo, string $studentId, array $committeeIds): array
{
    $clean = [];
    foreach ($committeeIds as $cid) {
        $id = strtolower(trim($cid));
        if ($id !== '' && !in_array($id, $clean, true)) {
            $clean[] = $id;
        }
    }
    if (count($clean) === 0) {
        return ['allowed' => true, 'error' => null];
    }

    $placeholders = implode(', ', array_fill(0, count($clean), '?'));
    $stmt = $pdo->prepare(
        "SELECT
            st.college_id,
            EXISTS (
                SELECT 1
                FROM committee_college_blacklist ccb
                WHERE ccb.committee_id IN ({$placeholders})
                  AND ccb.college_id = st.college_id
            ) AS is_blacklisted,
            EXISTS (
                SELECT 1
                FROM committee_college_blacklist ccb
                WHERE ccb.committee_id IN ({$placeholders})
            ) AS committee_has_blacklist
         FROM students st
         WHERE st.id = ?
         LIMIT 1"
    );
    $stmt->execute(array_merge($clean, $clean, [$studentId]));
    $row = $stmt->fetch();

    if (!is_array($row)) {
        return ['allowed' => false, 'error' => 'Student account not found.'];
    }
    if (unitik_pg_bool($row['is_blacklisted'] ?? false)) {
        return [
            'allowed' => false,
            'error' => 'Registrations from your college are currently restricted for this event.',
        ];
    }
    if (($row['college_id'] === null || $row['college_id'] === '')
        && unitik_pg_bool($row['committee_has_blacklist'] ?? false)) {
        return [
            'allowed' => false,
            'error' => 'Confirm and lock your college on the Dashboard before registering for this event.',
        ];
    }

    return ['allowed' => true, 'error' => null];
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
 * Hydrates a single ticket payload (with entitlements) by its UUID.
 *
 * @return array<string, mixed>|null
 */
function unitik_load_ticket_payload_by_id(PDO $pdo, string $ticketId): ?array
{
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
        return null;
    }

    $entitlementsMap = unitik_fetch_entitlements_for_tickets($pdo, [$ticketId]);
    return unitik_ticket_payload($row, $entitlementsMap[$ticketId] ?? []);
}

/**
 * Returns all active waiting FIFO queue entries for a student with live position and queue size.
 *
 * @return list<array<string, mixed>>
 */
function unitik_fetch_student_waitlist(PDO $pdo, string $studentId): array
{
    $stmt = $pdo->prepare(
        "WITH ranked AS (
            SELECT
                w.id,
                w.event_id,
                w.tier_id,
                w.student_id,
                w.team_name,
                w.created_at,
                ROW_NUMBER() OVER (PARTITION BY w.tier_id ORDER BY w.created_at ASC, w.id ASC) AS queue_position,
                COUNT(*) OVER (PARTITION BY w.tier_id) AS queue_total
            FROM ticket_waitlist w
            WHERE w.status = 'waiting'
        )
        SELECT
            r.id,
            r.event_id,
            r.tier_id,
            r.team_name,
            r.created_at,
            r.queue_position,
            r.queue_total,
            e.title AS event_title,
            e.event_date,
            e.event_kind,
            v.venue_name AS venue,
            tt.name AS tier_name,
            tt.price AS tier_price
        FROM ranked r
        JOIN events e ON e.id = r.event_id
        JOIN ticket_tiers tt ON tt.id = r.tier_id
        LEFT JOIN venues v ON v.id = e.venue_id
        WHERE r.student_id = :student_id
        ORDER BY r.created_at ASC"
    );
    $stmt->execute(['student_id' => $studentId]);

    $items = [];
    foreach ($stmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $items[] = [
            'id' => (string) $row['id'],
            'event_id' => (string) $row['event_id'],
            'tier_id' => (string) $row['tier_id'],
            'event_title' => (string) $row['event_title'],
            'event_date' => isset($row['event_date']) && $row['event_date'] !== null ? (string) $row['event_date'] : '',
            'event_kind' => isset($row['event_kind']) && $row['event_kind'] !== null ? (string) $row['event_kind'] : 'standalone',
            'venue' => isset($row['venue']) && $row['venue'] !== null && $row['venue'] !== ''
                ? (string) $row['venue']
                : 'To be announced',
            'tier_name' => (string) $row['tier_name'],
            'tier_price' => isset($row['tier_price']) && $row['tier_price'] !== null
                ? number_format((float) $row['tier_price'], 2, '.', '')
                : '0.00',
            'team_name' => isset($row['team_name']) && $row['team_name'] !== null && $row['team_name'] !== ''
                ? (string) $row['team_name']
                : null,
            'position' => (int) ($row['queue_position'] ?? 1),
            'queue_total' => (int) ($row['queue_total'] ?? 1),
            'joined_at' => (string) $row['created_at'],
        ];
    }

    return $items;
}

/**
 * Atomically promotes the oldest eligible FIFO waitlist student into a freed tier seat.
 * MUST be invoked inside an active PDO transaction where the target ticket_tiers row is already locked FOR UPDATE.
 *
 * @return array{
 *   waitlist_id: string,
 *   student: array{id: string, full_name: string, email: string, roll_number: ?string},
 *   ticket_id: string,
 *   ticket_payload: array<string, mixed>,
 *   event_title: string,
 *   tier_name: string
 * }|null
 */
function unitik_promote_next_waitlist(PDO $pdo, string $eventId, string $tierId): ?array
{
    $eStmt = $pdo->prepare(
        'SELECT e.id, e.title, e.event_kind, e.parent_event_id, e.committee_id,
                pe.committee_id AS parent_committee_id, e.max_tickets_per_user,
                tt.name AS tier_name, tt.capacity AS tier_capacity
         FROM events e
         JOIN ticket_tiers tt ON tt.id = :tier_id AND tt.event_id = e.id
         LEFT JOIN events pe ON pe.id = e.parent_event_id
         WHERE e.id = :event_id
         LIMIT 1'
    );
    $eStmt->execute([
        'tier_id' => $tierId,
        'event_id' => $eventId,
    ]);
    $meta = $eStmt->fetch();
    if ($meta === false) {
        return null;
    }

    // Confirm there is genuinely an open seat in this tier before promoting
    $tierCap = (int) ($meta['tier_capacity'] ?? 0);
    if (unitik_count_tier_sold($pdo, $tierId) >= $tierCap) {
        return null;
    }

    $eventKind = (string) ($meta['event_kind'] ?? 'standalone');
    $parentEventId = isset($meta['parent_event_id']) && $meta['parent_event_id'] !== null && $meta['parent_event_id'] !== ''
        ? strtolower((string) $meta['parent_event_id'])
        : null;
    $maxPerUser = max(1, (int) ($meta['max_tickets_per_user'] ?? 5));

    $committeeIds = [];
    if (!empty($meta['committee_id'])) {
        $committeeIds[] = strtolower((string) $meta['committee_id']);
    }
    if (!empty($meta['parent_committee_id'])) {
        $committeeIds[] = strtolower((string) $meta['parent_committee_id']);
    }

    // Lock candidate FIFO queue rows without blocking concurrent transactions
    $qStmt = $pdo->prepare(
        "SELECT w.id, w.student_id, w.team_name, s.full_name, s.email, s.roll_number
         FROM ticket_waitlist w
         JOIN students s ON s.id = w.student_id
         WHERE w.tier_id = :tier_id
           AND w.status = 'waiting'
         ORDER BY w.created_at ASC, w.id ASC
         FOR UPDATE OF w SKIP LOCKED"
    );
    $qStmt->execute(['tier_id' => $tierId]);
    $candidates = $qStmt->fetchAll();

    $expireStmt = $pdo->prepare("UPDATE ticket_waitlist SET status = 'expired' WHERE id = :id");

    foreach ($candidates as $cand) {
        if (!is_array($cand)) {
            continue;
        }
        $waitlistId = (string) $cand['id'];
        $candStudentId = (string) $cand['student_id'];
        $candTeamName = isset($cand['team_name']) && $cand['team_name'] !== null && trim((string) $cand['team_name']) !== ''
            ? trim((string) $cand['team_name'])
            : null;

        // Re-verify PR college blacklist eligibility at promotion time
        $blCheck = unitik_check_pr_blacklist_for_student($pdo, $candStudentId, $committeeIds);
        if (!$blCheck['allowed']) {
            $expireStmt->execute(['id' => $waitlistId]);
            continue;
        }

        $promotedTicketId = null;

        if ($eventKind === 'standalone') {
            $heldStmt = $pdo->prepare(
                'SELECT COUNT(*) AS held
                 FROM tickets
                 WHERE event_id = :event_id AND (student_id = :sid_1 OR user_id = :sid_2)'
            );
            $heldStmt->execute([
                'event_id' => $eventId,
                'sid_1' => $candStudentId,
                'sid_2' => $candStudentId,
            ]);
            $heldCount = (int) ($heldStmt->fetch()['held'] ?? 0);
            if ($heldCount >= $maxPerUser) {
                $expireStmt->execute(['id' => $waitlistId]);
                continue;
            }

            $promotedTicketId = unitik_create_ticket_row($pdo, $eventId, $tierId, $candStudentId, $candTeamName);
            if ($promotedTicketId === null) {
                continue;
            }
        } else {
            $festId = $eventKind === 'fest' ? $eventId : $parentEventId;
            if ($festId === null) {
                return null;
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
                'sid_1' => $candStudentId,
                'sid_2' => $candStudentId,
            ]);
            $masterRow = $masterStmt->fetch();

            if (is_array($masterRow) && isset($masterRow['id'])) {
                $promotedTicketId = (string) $masterRow['id'];
                // Skip if candidate already registered for this fest/sub-event via another tier
                $dupEnt = $pdo->prepare(
                    'SELECT id FROM ticket_entitlements WHERE ticket_id = :ticket_id AND event_id = :event_id LIMIT 1'
                );
                $dupEnt->execute([
                    'ticket_id' => $promotedTicketId,
                    'event_id' => $eventId,
                ]);
                if ($dupEnt->fetch() !== false) {
                    $expireStmt->execute(['id' => $waitlistId]);
                    continue;
                }
            } else {
                $promotedTicketId = unitik_create_ticket_row($pdo, $festId, null, $candStudentId, null);
                if ($promotedTicketId === null) {
                    continue;
                }
            }

            // Auto Main Gate Pass if promoted into a sub-event without an existing Gate Pass
            if ($eventKind === 'sub_event') {
                $gateCheck = $pdo->prepare(
                    'SELECT id FROM ticket_entitlements WHERE ticket_id = :ticket_id AND event_id = :fest_id LIMIT 1'
                );
                $gateCheck->execute([
                    'ticket_id' => $promotedTicketId,
                    'fest_id' => $festId,
                ]);
                if ($gateCheck->fetch() === false) {
                    $freeGateStmt = $pdo->prepare(
                        'SELECT id, capacity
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
                        $gateCap = (int) $freeGateRow['capacity'];
                        if (unitik_count_tier_sold($pdo, (string) $freeGateRow['id']) < $gateCap) {
                            $autoGateTierId = (string) $freeGateRow['id'];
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
                        'ticket_id' => $promotedTicketId,
                        'event_id' => $festId,
                        'tier_id' => $autoGateTierId,
                    ]);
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
                'ticket_id' => $promotedTicketId,
                'event_id' => $eventId,
                'tier_id' => $tierId,
                'team_name' => $candTeamName,
            ]);

            $reactivate = $pdo->prepare('UPDATE tickets SET scan_status = FALSE WHERE id = :id');
            $reactivate->execute(['id' => $promotedTicketId]);

            // Clear any duplicate waiting entries this student had on other tiers of the same fest/sub-event
            $clearSiblings = $pdo->prepare(
                "UPDATE ticket_waitlist
                 SET status = 'expired'
                 WHERE event_id = :event_id
                   AND student_id = :student_id
                   AND status = 'waiting'
                   AND id <> :keep_id"
            );
            $clearSiblings->execute([
                'event_id' => $eventId,
                'student_id' => $candStudentId,
                'keep_id' => $waitlistId,
            ]);
        }

        $markPromoted = $pdo->prepare(
            "UPDATE ticket_waitlist
             SET status = 'promoted',
                 promoted_ticket_id = :ticket_id,
                 promoted_at = CURRENT_TIMESTAMP
             WHERE id = :id"
        );
        $markPromoted->execute([
            'ticket_id' => $promotedTicketId,
            'id' => $waitlistId,
        ]);

        $ticketPayload = unitik_load_ticket_payload_by_id($pdo, $promotedTicketId);
        if ($ticketPayload === null) {
            return null;
        }

        return [
            'waitlist_id' => $waitlistId,
            'student' => [
                'id' => $candStudentId,
                'full_name' => (string) $cand['full_name'],
                'email' => (string) $cand['email'],
                'roll_number' => isset($cand['roll_number']) && $cand['roll_number'] !== null
                    ? (string) $cand['roll_number']
                    : null,
            ],
            'ticket_id' => $promotedTicketId,
            'ticket_payload' => $ticketPayload,
            'event_title' => (string) $meta['title'],
            'tier_name' => (string) $meta['tier_name'],
        ];
    }

    return null;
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