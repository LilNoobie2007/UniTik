<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

$body = unitik_bootstrap();
unitik_require_method('POST');
$input = unitik_event_input($body);

$pdo = null;

try {
    $user = unitik_require_planner();
    $pdo = db();

    if ($input['event_kind'] === 'sub_event' && $input['parent_event_id'] !== null) {
        $parentFest = unitik_verify_parent_fest($pdo, $user, $input['parent_event_id']);
        $committeeId = isset($parentFest['committee_id']) && $parentFest['committee_id'] !== null && $parentFest['committee_id'] !== ''
            ? (string) $parentFest['committee_id']
            : null;
    } else {
        $committeeId = unitik_verify_event_committee($pdo, $user, $input['committee_id']);
    }

    $pdo->beginTransaction();

    $venueId = unitik_resolve_venue($input['venue'], $input['venue_url'], $input['capacity']);

    $stmt = $pdo->prepare(
        'INSERT INTO events (
            id, organizer_id, committee_id, parent_event_id, event_kind,
            team_mode, team_min_size, team_max_size,
            title, description, event_date, venue_id,
            ticket_price, image_url, max_tickets_per_user, status
         )
         VALUES (
            gen_random_uuid(), :organizer_id, :committee_id, :parent_event_id, :event_kind,
            :team_mode, :team_min_size, :team_max_size,
            :title, :description, :event_date, :venue_id,
            :ticket_price, :image_url, :max_tickets_per_user, :status
         )
         RETURNING id'
    );

    $stmt->execute([
        'organizer_id' => $user['id'],
        'committee_id' => $committeeId,
        'parent_event_id' => $input['parent_event_id'],
        'event_kind' => $input['event_kind'],
        'team_mode' => $input['team_mode'],
        'team_min_size' => $input['team_min_size'],
        'team_max_size' => $input['team_max_size'],
        'title' => $input['title'],
        'description' => $input['description'],
        'event_date' => $input['event_date'],
        'venue_id' => $venueId,
        'ticket_price' => $input['ticket_price'],
        'image_url' => $input['image_url'],
        'max_tickets_per_user' => $input['max_tickets_per_user'],
        'status' => 'published',
    ]);

    $created = $stmt->fetch();
    if ($created === false) {
        $pdo->rollBack();
        unitik_json(500, ['ok' => false, 'error' => 'Event could not be published.']);
    }

    $eventId = (string) $created['id'];
    unitik_sync_event_tiers($pdo, $eventId, $input['tiers']);
    $pdo->commit();

    $event = unitik_find_event($eventId);
    if ($event === null) {
        unitik_json(500, ['ok' => false, 'error' => 'Event could not be published.']);
    }

    $tiersMap = unitik_fetch_tiers_for_events([$eventId]);

    unitik_json(201, [
        'ok' => true,
        'event' => unitik_event_payload($event, true, $tiersMap[$eventId] ?? []),
    ]);
} catch (DomainException $e) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(409, ['ok' => false, 'error' => $e->getMessage()]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Event could not be published.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}   