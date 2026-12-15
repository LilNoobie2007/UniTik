<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';
require_once __DIR__ . '/email_template.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$ticketCode = isset($body['ticket_code']) && is_string($body['ticket_code'])
    ? strtoupper(trim($body['ticket_code']))
    : '';
$entitlementId = isset($body['entitlement_id']) && is_string($body['entitlement_id']) && trim($body['entitlement_id']) !== ''
    ? strtolower(trim($body['entitlement_id']))
    : null;

if ($ticketCode === '' || strlen($ticketCode) > 64) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid ticket_code is required.']);
}
if ($entitlementId !== null && !unitik_is_uuid($entitlementId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid entitlement_id is required.']);
}

$pdo = null;

try {
    $student = unitik_require_student();
    unitik_rate_limit('cancel_student', 15, 300, $student['id']);

    $pdo = db();
    $pdo->beginTransaction();

    $tStmt = $pdo->prepare(
        'SELECT t.id, t.event_id, t.tier_id, t.ticket_hash, t.scan_status,
                e.title AS event_title, e.event_kind
         FROM tickets t
         JOIN events e ON e.id = t.event_id
         WHERE upper(t.ticket_hash) = :code
           AND (t.student_id = :sid_1 OR t.user_id = :sid_2)
         LIMIT 1
         FOR UPDATE OF t'
    );
    $tStmt->execute([
        'code' => $ticketCode,
        'sid_1' => $student['id'],
        'sid_2' => $student['id'],
    ]);
    $ticketRow = $tStmt->fetch();
    if ($ticketRow === false) {
        $pdo->rollBack();
        unitik_json(404, ['ok' => false, 'error' => 'Ticket pass not found in your wallet.']);
    }

    $ticketId = (string) $ticketRow['id'];
    $ticketEventId = strtolower((string) $ticketRow['event_id']);
    $ticketEventKind = (string) ($ticketRow['event_kind'] ?? 'standalone');

    // Check if this pass is a Master Fest container (has entitlements or event_kind === 'fest')
    $entListStmt = $pdo->prepare(
        'SELECT te.id, te.event_id, te.tier_id, te.is_auto_gate, te.scan_status,
                e.title AS ent_title, e.event_kind AS ent_kind
         FROM ticket_entitlements te
         JOIN events e ON e.id = te.event_id
         WHERE te.ticket_id = :ticket_id
         FOR UPDATE OF te'
    );
    $entListStmt->execute(['ticket_id' => $ticketId]);
    $entRows = $entListStmt->fetchAll();

    $isMasterPass = $ticketEventKind === 'fest' || count($entRows) > 0;
    $freedEventId = $ticketEventId;
    $freedTierId = null;
    $cancelledTitle = (string) $ticketRow['event_title'];
    $ticketDeleted = false;

    if (!$isMasterPass) {
        // Standalone Pass Cancellation
        if (unitik_pg_bool($ticketRow['scan_status'] ?? false)) {
            $pdo->rollBack();
            unitik_json(409, ['ok' => false, 'error' => 'This pass has already been scanned at the gate and cannot be cancelled.']);
        }

        $freedTierId = isset($ticketRow['tier_id']) && $ticketRow['tier_id'] !== null
            ? strtolower((string) $ticketRow['tier_id'])
            : null;

        if ($freedTierId !== null) {
            $lockTier = $pdo->prepare('SELECT id FROM ticket_tiers WHERE id = :id FOR UPDATE');
            $lockTier->execute(['id' => $freedTierId]);
        }

        $delTicket = $pdo->prepare('DELETE FROM tickets WHERE id = :id');
        $delTicket->execute(['id' => $ticketId]);
        $ticketDeleted = true;
    } else {
        // Umbrella Fest Master QR Entitlement Cancellation
        if (count($entRows) === 0) {
            if (unitik_pg_bool($ticketRow['scan_status'] ?? false)) {
                $pdo->rollBack();
                unitik_json(409, ['ok' => false, 'error' => 'Redeemed passes cannot be cancelled.']);
            }
            $delTicket = $pdo->prepare('DELETE FROM tickets WHERE id = :id');
            $delTicket->execute(['id' => $ticketId]);
            $ticketDeleted = true;
        } else {
            $targetEnt = null;
            if ($entitlementId === null) {
                if (count($entRows) === 1) {
                    $targetEnt = $entRows[0];
                } else {
                    $pdo->rollBack();
                    unitik_json(400, ['ok' => false, 'error' => 'Specify which checkpoint entitlement to cancel on your Master Fest QR.']);
                }
            } else {
                foreach ($entRows as $er) {
                    if (is_array($er) && strtolower((string) $er['id']) === $entitlementId) {
                        $targetEnt = $er;
                        break;
                    }
                }
            }

            if (!is_array($targetEnt)) {
                $pdo->rollBack();
                unitik_json(404, ['ok' => false, 'error' => 'Checkpoint registration not found on this Master Fest QR.']);
            }

            if (unitik_pg_bool($targetEnt['scan_status'] ?? false)) {
                $pdo->rollBack();
                unitik_json(409, ['ok' => false, 'error' => 'This checkpoint has already been checked in and cannot be cancelled.']);
            }

            $targetKind = (string) ($targetEnt['ent_kind'] ?? 'sub_event');
            // Prevent cancelling Main Gate Pass while sub-event registrations still rely on it
            if ($targetKind === 'fest') {
                $hasSubEvents = false;
                foreach ($entRows as $er) {
                    if (is_array($er) && (string) ($er['ent_kind'] ?? '') === 'sub_event') {
                        $hasSubEvents = true;
                        break;
                    }
                }
                if ($hasSubEvents) {
                    $pdo->rollBack();
                    unitik_json(409, [
                        'ok' => false,
                        'error' => 'Cancel your sub-event registrations first before cancelling your Main Gate Pass.',
                    ]);
                }
            }

            $freedEventId = strtolower((string) $targetEnt['event_id']);
            $freedTierId = isset($targetEnt['tier_id']) && $targetEnt['tier_id'] !== null
                ? strtolower((string) $targetEnt['tier_id'])
                : null;
            $cancelledTitle = $targetKind === 'fest'
                ? (string) $targetEnt['ent_title'] . ' (Main Gate Pass)'
                : (string) $targetEnt['ent_title'];

            if ($freedTierId !== null) {
                $lockTier = $pdo->prepare('SELECT id FROM ticket_tiers WHERE id = :id FOR UPDATE');
                $lockTier->execute(['id' => $freedTierId]);
            }

            $delEnt = $pdo->prepare('DELETE FROM ticket_entitlements WHERE id = :id');
            $delEnt->execute(['id' => (string) $targetEnt['id']]);

            $remainingEnts = [];
            foreach ($entRows as $er) {
                if (is_array($er) && (string) $er['id'] !== (string) $targetEnt['id']) {
                    $remainingEnts[] = $er;
                }
            }

            if (count($remainingEnts) === 0) {
                $delTicket = $pdo->prepare('DELETE FROM tickets WHERE id = :id');
                $delTicket->execute(['id' => $ticketId]);
                $ticketDeleted = true;
            } else {
                $allRemainingScanned = true;
                foreach ($remainingEnts as $re) {
                    if (!unitik_pg_bool($re['scan_status'] ?? false)) {
                        $allRemainingScanned = false;
                        break;
                    }
                }
                $updMaster = $pdo->prepare('UPDATE tickets SET scan_status = :scanned WHERE id = :id');
                $updMaster->execute([
                    'scanned' => $allRemainingScanned ? 'true' : 'false',
                    'id' => $ticketId,
                ]);
            }
        }
    }

    // Atomically promote the oldest eligible FIFO waitlisted student into the freed tier seat
    $promotion = null;
    if ($freedTierId !== null) {
        $promotion = unitik_promote_next_waitlist($pdo, $freedEventId, $freedTierId);
    }

    // Build updated tier snapshot for immediate UI seat-count sync
    $tierSnapshot = null;
    if ($freedTierId !== null) {
        $tSnapStmt = $pdo->prepare('SELECT id, name, price, capacity FROM ticket_tiers WHERE id = :id LIMIT 1');
        $tSnapStmt->execute(['id' => $freedTierId]);
        $tSnapRow = $tSnapStmt->fetch();
        if (is_array($tSnapRow)) {
            $cap = (int) $tSnapRow['capacity'];
            $sold = unitik_count_tier_sold($pdo, $freedTierId);
            $tierSnapshot = [
                'event_id' => $freedEventId,
                'id' => $freedTierId,
                'name' => (string) $tSnapRow['name'],
                'price' => number_format((float) $tSnapRow['price'], 2, '.', ''),
                'capacity' => $cap,
                'sold' => $sold,
                'remaining' => max(0, $cap - $sold),
            ];
        }
    }

    $updatedTicket = $ticketDeleted ? null : unitik_load_ticket_payload_by_id($pdo, $ticketId);

    $pdo->commit();

    // Post-commit telemetry & optional SMTP pass delivery for the promoted student
    unitik_emit_radar_telemetry([
        'type' => 'cancelled',
        'ticket_code' => $ticketCode,
        'event_title' => $cancelledTitle,
        'tier_name' => $tierSnapshot['name'] ?? 'General Admission',
        'gate' => 'wallet',
        'holder_name' => $student['full_name'],
        'signature_verified' => true,
        'recorded_at' => gmdate('c'),
    ]);

    if ($promotion !== null) {
        unitik_emit_radar_telemetry([
            'type' => 'waitlist_promoted',
            'ticket_code' => (string) ($promotion['ticket_payload']['ticket_code'] ?? ''),
            'event_title' => $promotion['event_title'],
            'tier_name' => $promotion['tier_name'],
            'gate' => 'waitlist',
            'holder_name' => $promotion['student']['full_name'],
            'signature_verified' => true,
            'recorded_at' => gmdate('c'),
        ]);

        // Send pass email if SMTP is configured (silent skip otherwise)
        try {
            unitik_send_ticket_email($promotion['student'], $promotion['ticket_payload']);
        } catch (Throwable) {
            // Never fail cancellation response if optional SMTP fails
        }
    }

    $msg = $promotion !== null
        ? "Cancelled \"{$cancelledTitle}\". Your freed seat was automatically assigned to the next waitlisted student."
        : "Cancelled \"{$cancelledTitle}\" and released your seat back to campus availability.";

    unitik_json(200, [
        'ok' => true,
        'message' => $msg,
        'ticket_deleted' => $ticketDeleted,
        'ticket_code' => $ticketCode,
        'cancelled_event_id' => $freedEventId,
        'ticket' => $updatedTicket,
        'tier' => $tierSnapshot,
        'waitlist_promoted' => $promotion !== null,
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Ticket could not be cancelled.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}