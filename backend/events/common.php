<?php
declare(strict_types=1);

function unitik_validate_optional_url(mixed $raw, string $label): ?string
{
    if (!is_string($raw)) {
        return null;
    }
    $trimmed = trim($raw);
    if ($trimmed === '') {
        return null;
    }
    if (strlen($trimmed) > 2048 || filter_var($trimmed, FILTER_VALIDATE_URL) === false) {
        unitik_json(400, ['ok' => false, 'error' => $label . ' must be a valid http(s) URL.']);
    }
    $scheme = strtolower((string) parse_url($trimmed, PHP_URL_SCHEME));
    if ($scheme !== 'http' && $scheme !== 'https') {
        unitik_json(400, ['ok' => false, 'error' => $label . ' must start with http:// or https://.']);
    }

    return $trimmed;
}

/**
 * Parses and sanitizes event category tags (accepts string[] or comma-separated string).
 * Max 8 tags, 1–32 characters each, deduplicated case-insensitively.
 *
 * @return list<string>
 */
function unitik_parse_category_tags(mixed $raw): array
{
    $items = [];
    if (is_array($raw)) {
        foreach ($raw as $entry) {
            if (is_string($entry)) {
                $items[] = $entry;
            }
        }
    } elseif (is_string($raw) && trim($raw) !== '') {
        $items = explode(',', $raw);
    }

    $clean = [];
    $seen = [];
    foreach ($items as $item) {
        $normalized = trim(preg_replace('/\s+/', ' ', $item) ?? $item);
        if ($normalized === '') {
            continue;
        }
        $len = function_exists('mb_strlen') ? mb_strlen($normalized) : strlen($normalized);
        if ($len > 32) {
            unitik_json(400, ['ok' => false, 'error' => 'Each category tag must be 32 characters or fewer.']);
        }
        if (preg_match('/^[A-Za-z0-9][A-Za-z0-9 &\/+\'-]{0,31}$/', $normalized) !== 1) {
            unitik_json(400, ['ok' => false, 'error' => 'Category tags may only contain letters, numbers, spaces, &, /, +, -, or apostrophes.']);
        }
        $key = strtolower($normalized);
        if (isset($seen[$key])) {
            continue;
        }
        $seen[$key] = true;
        $clean[] = $normalized;
        if (count($clean) > 8) {
            unitik_json(400, ['ok' => false, 'error' => 'An event can have at most 8 category tags.']);
        }
    }

    return $clean;
}

/**
 * Encodes tags as a JSON array string for pooler-safe PostgreSQL TEXT[] binding.
 *
 * @param list<string> $tags
 */
function unitik_tags_to_json(array $tags): string
{
    $encoded = json_encode(array_values($tags), JSON_UNESCAPED_UNICODE);
    return is_string($encoded) ? $encoded : '[]';
}

/**
 * Decodes `COALESCE(to_json(e.category_tags), '[]'::json)` into a clean PHP string list.
 *
 * @return list<string>
 */
function unitik_decode_tags_json(mixed $raw): array
{
    if (is_array($raw)) {
        return array_values(array_filter(array_map('strval', $raw), static fn (string $v): bool => $v !== ''));
    }
    if (!is_string($raw) || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) {
        return [];
    }
    $out = [];
    foreach ($decoded as $item) {
        if (is_string($item) && trim($item) !== '') {
            $out[] = trim($item);
        }
    }
    return $out;
}

/**
 * Validates that a supplied committee_id exists, is active, and is owned by the planner (or super-admin).
 *
 * @param array<string, mixed> $user
 */
function unitik_verify_event_committee(PDO $pdo, array $user, ?string $committeeId): ?string
{
    if ($committeeId === null || trim($committeeId) === '') {
        return null;
    }

    $cleanId = strtolower(trim($committeeId));
    if (!unitik_is_uuid($cleanId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid committee id.']);
    }

    $stmt = $pdo->prepare(
        "SELECT id, organizer_id FROM committees WHERE id = :id AND status = 'active' LIMIT 1"
    );
    $stmt->execute(['id' => $cleanId]);
    $row = $stmt->fetch();

    if ($row === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Selected committee was not found.']);
    }
    if ($user['role'] !== 'admin' && strtolower((string) $row['organizer_id']) !== strtolower((string) $user['id'])) {
        unitik_json(403, ['ok' => false, 'error' => 'You can only link events to your own committees.']);
    }

    return $cleanId;
}

/**
 * Validates that a sub-event's parent exists, is an Umbrella Fest, and is managed by the planner.
 * Returns the parent row so the sub-event can automatically inherit its committee_id.
 *
 * @param array<string, mixed> $user
 * @return array<string, mixed>
 */
function unitik_verify_parent_fest(PDO $pdo, array $user, string $parentEventId, ?string $selfEventId = null): array
{
    if ($selfEventId !== null && strtolower($parentEventId) === strtolower($selfEventId)) {
        unitik_json(400, ['ok' => false, 'error' => 'An event cannot be its own parent fest.']);
    }

    $stmt = $pdo->prepare(
        'SELECT id, title, organizer_id, committee_id, event_kind
         FROM events
         WHERE id = :id
         LIMIT 1'
    );
    $stmt->execute(['id' => $parentEventId]);
    $parent = $stmt->fetch();

    if ($parent === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Selected parent fest was not found.']);
    }
    if ((string) ($parent['event_kind'] ?? 'standalone') !== 'fest') {
        unitik_json(400, ['ok' => false, 'error' => 'Sub-events can only be attached to an Umbrella Fest.']);
    }
    if (!unitik_can_manage_event($user, (string) ($parent['organizer_id'] ?? ''))) {
        unitik_json(403, ['ok' => false, 'error' => 'You can only add sub-events to Umbrella Fests you own.']);
    }

    return $parent;
}

/**
 * @param array<string, mixed> $body
 * @return array{
 *   title: string,
 *   description: ?string,
 *   event_date: string,
 *   venue: string,
 *   venue_url: ?string,
 *   image_url: ?string,
 *   committee_id: ?string,
 *   event_kind: string,
 *   parent_event_id: ?string,
 *   team_mode: string,
 *   team_min_size: int,
 *   team_max_size: int,
 *   capacity: int,
 *   max_tickets_per_user: int,
 *   ticket_price: string,
 *   category_tags: list<string>,
 *   tiers: list<array{id: ?string, name: string, price: string, capacity: int, sort_order: int}>
 * }
 */
function unitik_event_input(array $body): array
{
    $title = isset($body['title']) && is_string($body['title']) ? trim($body['title']) : '';
    $venue = isset($body['venue']) && is_string($body['venue']) ? trim($body['venue']) : '';
    $description = isset($body['description']) && is_string($body['description']) ? trim($body['description']) : '';
    $rawDate = isset($body['event_date']) && is_string($body['event_date']) ? trim($body['event_date']) : '';

    $titleLength = function_exists('mb_strlen') ? mb_strlen($title) : strlen($title);
    $venueLength = function_exists('mb_strlen') ? mb_strlen($venue) : strlen($venue);
    $descriptionLength = function_exists('mb_strlen') ? mb_strlen($description) : strlen($description);

    if ($title === '' || $titleLength > 200) {
        unitik_json(400, ['ok' => false, 'error' => 'Title must be 1–200 characters.']);
    }
    if ($venue === '' || $venueLength > 200) {
        unitik_json(400, ['ok' => false, 'error' => 'Venue must be 1–200 characters.']);
    }
    if ($descriptionLength > 4000) {
        unitik_json(400, ['ok' => false, 'error' => 'Description must be 4000 characters or fewer.']);
    }
    if ($rawDate === '') {
        unitik_json(400, ['ok' => false, 'error' => 'Event date is required.']);
    }

    try {
        $when = new DateTimeImmutable($rawDate);
    } catch (Exception) {
        unitik_json(400, ['ok' => false, 'error' => 'Event date is not valid.']);
    }

    $venueUrl = unitik_validate_optional_url($body['venue_url'] ?? null, 'Venue URL');
    $imageUrl = unitik_validate_optional_url($body['image_url'] ?? null, 'Event image URL');
    $categoryTags = unitik_parse_category_tags($body['category_tags'] ?? []);

    $committeeId = null;
    if (isset($body['committee_id']) && is_string($body['committee_id']) && trim($body['committee_id']) !== '') {
        $candidate = strtolower(trim($body['committee_id']));
        if (!unitik_is_uuid($candidate)) {
            unitik_json(400, ['ok' => false, 'error' => 'Invalid committee id.']);
        }
        $committeeId = $candidate;
    }

    $eventKind = isset($body['event_kind']) && is_string($body['event_kind'])
        ? strtolower(trim($body['event_kind']))
        : 'standalone';
    if (!in_array($eventKind, ['standalone', 'fest', 'sub_event'], true)) {
        unitik_json(400, ['ok' => false, 'error' => 'Event type must be standalone, fest, or sub_event.']);
    }

    $parentEventId = null;
    if (isset($body['parent_event_id']) && is_string($body['parent_event_id']) && trim($body['parent_event_id']) !== '') {
        $candidateParent = strtolower(trim($body['parent_event_id']));
        if (!unitik_is_uuid($candidateParent)) {
            unitik_json(400, ['ok' => false, 'error' => 'Invalid parent fest id.']);
        }
        $parentEventId = $candidateParent;
    }

    if ($eventKind === 'sub_event' && $parentEventId === null) {
        unitik_json(400, ['ok' => false, 'error' => 'Select a parent Umbrella Fest for this sub-event.']);
    }
    if ($eventKind !== 'sub_event') {
        $parentEventId = null;
    }

    $teamMode = isset($body['team_mode']) && is_string($body['team_mode'])
        ? strtolower(trim($body['team_mode']))
        : 'solo';
    if ($teamMode !== 'solo' && $teamMode !== 'team') {
        unitik_json(400, ['ok' => false, 'error' => 'Team mode must be solo or team.']);
    }
    if ($eventKind === 'fest') {
        $teamMode = 'solo';
    }

    $teamMin = 1;
    $teamMax = 1;
    if ($teamMode === 'team') {
        $rawMin = $body['team_min_size'] ?? 2;
        $rawMax = $body['team_max_size'] ?? $rawMin;
        if (!is_numeric($rawMin) || !is_numeric($rawMax)) {
            unitik_json(400, ['ok' => false, 'error' => 'Team min and max sizes must be numbers.']);
        }
        $teamMin = (int) $rawMin;
        $teamMax = (int) $rawMax;
        if ($teamMin < 2 || $teamMin > 30) {
            unitik_json(400, ['ok' => false, 'error' => 'Team minimum size must be between 2 and 30 players.']);
        }
        if ($teamMax < $teamMin || $teamMax > 30) {
            unitik_json(400, ['ok' => false, 'error' => 'Team maximum size must be at least the minimum and 30 or fewer.']);
        }
    }

    $maxPerUser = 5;
    if (isset($body['max_tickets_per_user']) && $body['max_tickets_per_user'] !== '') {
        if (!is_numeric($body['max_tickets_per_user'])) {
            unitik_json(400, ['ok' => false, 'error' => 'Max tickets per student must be a number between 1 and 10.']);
        }
        $maxPerUser = (int) $body['max_tickets_per_user'];
        if ($maxPerUser < 1 || $maxPerUser > 10) {
            unitik_json(400, ['ok' => false, 'error' => 'Max tickets per student must be between 1 and 10.']);
        }
    }

    if ($eventKind !== 'standalone') {
        $maxPerUser = 1;
    }

    $tiers = [];
    if (isset($body['tiers']) && is_array($body['tiers']) && count($body['tiers']) > 0) {
        if (count($body['tiers']) > 10) {
            unitik_json(400, ['ok' => false, 'error' => 'An event can have at most 10 ticket tiers.']);
        }
        $seenNames = [];
        foreach (array_values($body['tiers']) as $index => $rawTier) {
            if (!is_array($rawTier)) {
                unitik_json(400, ['ok' => false, 'error' => 'Invalid ticket tier format.']);
            }
            $tierId = isset($rawTier['id']) && is_string($rawTier['id']) && trim($rawTier['id']) !== ''
                ? strtolower(trim($rawTier['id']))
                : null;
            if ($tierId !== null && !unitik_is_uuid($tierId)) {
                unitik_json(400, ['ok' => false, 'error' => 'Invalid ticket tier id.']);
            }

            $tierName = isset($rawTier['name']) && is_string($rawTier['name']) ? trim($rawTier['name']) : '';
            $tierNameLen = function_exists('mb_strlen') ? mb_strlen($tierName) : strlen($tierName);
            if ($tierName === '' || $tierNameLen > 80) {
                unitik_json(400, ['ok' => false, 'error' => 'Each ticket tier needs a name (1–80 characters).']);
            }
            $nameKey = strtolower($tierName);
            if (isset($seenNames[$nameKey])) {
                unitik_json(400, ['ok' => false, 'error' => 'Ticket tier names must be unique per event.']);
            }
            $seenNames[$nameKey] = true;

            $rawPrice = $rawTier['price'] ?? 0;
            if ($rawPrice === '' || $rawPrice === null) {
                $rawPrice = 0;
            }
            if (!is_numeric($rawPrice) || (float) $rawPrice < 0 || (float) $rawPrice > 100000) {
                unitik_json(400, ['ok' => false, 'error' => 'Tier price must be between 0 and 100000.']);
            }

            $rawCap = $rawTier['capacity'] ?? null;
            if (!is_numeric($rawCap)) {
                unitik_json(400, ['ok' => false, 'error' => 'Each ticket tier needs a valid seat capacity.']);
            }
            $tierCap = (int) $rawCap;
            if ($tierCap < 1 || $tierCap > 10000) {
                unitik_json(400, ['ok' => false, 'error' => 'Tier capacity must be between 1 and 10000 seats.']);
            }

            $tiers[] = [
                'id' => $tierId,
                'name' => $tierName,
                'price' => number_format((float) $rawPrice, 2, '.', ''),
                'capacity' => $tierCap,
                'sort_order' => $index,
            ];
        }
    } else {
        $priceRaw = $body['ticket_price'] ?? 0;
        if ($priceRaw === '' || $priceRaw === null) {
            $priceRaw = 0;
        }
        if (!is_numeric($priceRaw) || (float) $priceRaw < 0 || (float) $priceRaw > 100000) {
            unitik_json(400, ['ok' => false, 'error' => 'Ticket price must be a non-negative number.']);
        }
        $fallbackCap = 200;
        if (isset($body['capacity']) && $body['capacity'] !== '') {
            if (!is_numeric($body['capacity'])) {
                unitik_json(400, ['ok' => false, 'error' => 'Capacity must be a valid integer.']);
            }
            $fallbackCap = (int) $body['capacity'];
            if ($fallbackCap < 1 || $fallbackCap > 10000) {
                unitik_json(400, ['ok' => false, 'error' => 'Capacity must be between 1 and 10000 seats.']);
            }
        }
        $tiers[] = [
            'id' => null,
            'name' => $eventKind === 'fest' ? 'Main Gate Pass' : 'General Admission',
            'price' => number_format((float) $priceRaw, 2, '.', ''),
            'capacity' => $fallbackCap,
            'sort_order' => 0,
        ];
    }

    $totalCapacity = 0;
    $lowestPrice = null;
    foreach ($tiers as $tier) {
        $totalCapacity += $tier['capacity'];
        $p = (float) $tier['price'];
        if ($lowestPrice === null || $p < $lowestPrice) {
            $lowestPrice = $p;
        }
    }

    return [
        'title' => $title,
        'description' => $description === '' ? null : $description,
        'event_date' => $when->format(DateTimeInterface::ATOM),
        'venue' => $venue,
        'venue_url' => $venueUrl,
        'image_url' => $imageUrl,
        'committee_id' => $committeeId,
        'event_kind' => $eventKind,
        'parent_event_id' => $parentEventId,
        'team_mode' => $teamMode,
        'team_min_size' => $teamMin,
        'team_max_size' => $teamMax,
        'capacity' => $totalCapacity,
        'max_tickets_per_user' => $maxPerUser,
        'ticket_price' => number_format($lowestPrice ?? 0.0, 2, '.', ''),
        'category_tags' => $categoryTags,
        'tiers' => $tiers,
    ];
}

function unitik_resolve_venue(string $name, ?string $venueUrl = null, int $capacity = 200): string
{
    $pdo = db();
    $stmt = $pdo->prepare(
        'SELECT id, venue_url FROM venues WHERE lower(venue_name) = lower(:name) LIMIT 1'
    );
    $stmt->execute(['name' => $name]);
    $existing = $stmt->fetch();
    if ($existing !== false) {
        $venueId = (string) $existing['id'];
        if ($venueUrl !== null && $venueUrl !== (string) ($existing['venue_url'] ?? '')) {
            $update = $pdo->prepare('UPDATE venues SET venue_url = :url WHERE id = :id');
            $update->execute(['url' => $venueUrl, 'id' => $venueId]);
        }
        return $venueId;
    }

    $insert = $pdo->prepare(
        'INSERT INTO venues (id, venue_name, venue_url, max_capacity)
         VALUES (gen_random_uuid(), :name, :venue_url, :max_capacity)
         RETURNING id'
    );
    $insert->execute([
        'name' => $name,
        'venue_url' => $venueUrl,
        'max_capacity' => max(1, $capacity),
    ]);
    $created = $insert->fetch();

    if ($created === false) {
        throw new RuntimeException('Venue could not be saved.');
    }

    return (string) $created['id'];
}

/**
 * @param list<array{id: ?string, name: string, price: string, capacity: int, sort_order: int}> $tiers
 */
function unitik_sync_event_tiers(PDO $pdo, string $eventId, array $tiers): void
{
    $existingStmt = $pdo->prepare(
        'SELECT id, name FROM ticket_tiers WHERE event_id = :event_id FOR UPDATE'
    );
    $existingStmt->execute(['event_id' => $eventId]);
    $existingById = [];
    foreach ($existingStmt->fetchAll() as $row) {
        if (is_array($row)) {
            $existingById[strtolower((string) $row['id'])] = (string) $row['name'];
        }
    }

    $soldStmt = $pdo->prepare(
        'SELECT tier_id, SUM(cnt) AS sold
         FROM (
             SELECT tier_id, COUNT(*) AS cnt
             FROM tickets
             WHERE event_id = :event_id_1 AND tier_id IS NOT NULL
             GROUP BY tier_id
             UNION ALL
             SELECT tier_id, COUNT(*) AS cnt
             FROM ticket_entitlements
             WHERE event_id = :event_id_2 AND tier_id IS NOT NULL
             GROUP BY tier_id
         ) combined
         GROUP BY tier_id'
    );
    $soldStmt->execute([
        'event_id_1' => $eventId,
        'event_id_2' => $eventId,
    ]);
    $soldByTier = [];
    foreach ($soldStmt->fetchAll() as $row) {
        if (is_array($row)) {
            $soldByTier[strtolower((string) $row['tier_id'])] = (int) $row['sold'];
        }
    }

    $keptIds = [];
    foreach ($tiers as $tier) {
        if ($tier['id'] !== null && isset($existingById[$tier['id']])) {
            $keptIds[$tier['id']] = true;
        }
    }

    foreach ($existingById as $existingId => $existingName) {
        if (isset($keptIds[$existingId])) {
            continue;
        }
        $sold = $soldByTier[$existingId] ?? 0;
        if ($sold > 0) {
            throw new DomainException(
                'Cannot remove tier "' . $existingName . '" because ' . $sold . ' seat(s) have already been booked.'
            );
        }
        $del = $pdo->prepare('DELETE FROM ticket_tiers WHERE id = :id AND event_id = :event_id');
        $del->execute(['id' => $existingId, 'event_id' => $eventId]);
    }

    $updateStmt = $pdo->prepare(
        'UPDATE ticket_tiers
         SET name = :name, price = :price, capacity = :capacity, sort_order = :sort_order
         WHERE id = :id AND event_id = :event_id'
    );
    $insertStmt = $pdo->prepare(
        'INSERT INTO ticket_tiers (id, event_id, name, price, capacity, sort_order)
         VALUES (gen_random_uuid(), :event_id, :name, :price, :capacity, :sort_order)'
    );

    foreach ($tiers as $tier) {
        if ($tier['id'] !== null && isset($existingById[$tier['id']])) {
            $sold = $soldByTier[$tier['id']] ?? 0;
            if ($tier['capacity'] < $sold) {
                throw new DomainException(
                    'Capacity for "' . $tier['name'] . '" cannot be below already booked seats (' . $sold . ').'
                );
            }
            $updateStmt->execute([
                'id' => $tier['id'],
                'event_id' => $eventId,
                'name' => $tier['name'],
                'price' => $tier['price'],
                'capacity' => $tier['capacity'],
                'sort_order' => $tier['sort_order'],
            ]);
        } else {
            $insertStmt->execute([
                'event_id' => $eventId,
                'name' => $tier['name'],
                'price' => $tier['price'],
                'capacity' => $tier['capacity'],
                'sort_order' => $tier['sort_order'],
            ]);
        }
    }
}

/**
 * @param list<string> $eventIds
 * @return array<string, list<array{id: string, name: string, price: string, capacity: int, sold: int, remaining: int, sort_order: int}>>
 */
function unitik_fetch_tiers_for_events(array $eventIds): array
{
    if (count($eventIds) === 0) {
        return [];
    }

    $placeholders = implode(', ', array_fill(0, count($eventIds), '?'));
    $stmt = db()->prepare(
        "SELECT tt.id, tt.event_id, tt.name, tt.price, tt.capacity, tt.sort_order,
                (
                    (SELECT COUNT(*) FROM tickets t WHERE t.tier_id = tt.id)
                    +
                    (SELECT COUNT(*) FROM ticket_entitlements te WHERE te.tier_id = tt.id)
                ) AS sold
         FROM ticket_tiers tt
         WHERE tt.event_id IN ({$placeholders})
         ORDER BY tt.sort_order ASC, tt.created_at ASC"
    );
    $stmt->execute(array_values($eventIds));

    $byEvent = [];
    foreach ($stmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $eid = (string) $row['event_id'];
        $capacity = (int) $row['capacity'];
        $sold = (int) $row['sold'];
        $byEvent[$eid][] = [
            'id' => (string) $row['id'],
            'name' => (string) $row['name'],
            'price' => number_format((float) $row['price'], 2, '.', ''),
            'capacity' => $capacity,
            'sold' => $sold,
            'remaining' => max(0, $capacity - $sold),
            'sort_order' => (int) $row['sort_order'],
        ];
    }

    return $byEvent;
}

/**
 * @param array<string, mixed> $row
 * @param list<array{id: string, name: string, price: string, capacity: int, sold: int, remaining: int, sort_order: int}> $tiers
 * @return array<string, mixed>
 */
function unitik_event_payload(array $row, bool $canManage, array $tiers = []): array
{
    $venue = isset($row['venue']) && $row['venue'] !== null && $row['venue'] !== ''
        ? (string) $row['venue']
        : 'To be announced';

    $totalCapacity = 0;
    $totalSold = 0;
    foreach ($tiers as $tier) {
        $totalCapacity += $tier['capacity'];
        $totalSold += $tier['sold'];
    }

    if ($totalCapacity === 0 && isset($row['venue_capacity']) && $row['venue_capacity'] !== null) {
        $totalCapacity = (int) $row['venue_capacity'];
    }

    return [
        'id' => (string) $row['id'],
        'title' => (string) $row['title'],
        'description' => isset($row['description']) && $row['description'] !== null ? (string) $row['description'] : null,
        'event_date' => isset($row['event_date']) && $row['event_date'] !== null ? (string) $row['event_date'] : '',
        'venue' => $venue,
        'venue_url' => isset($row['venue_url']) && $row['venue_url'] !== null && $row['venue_url'] !== ''
            ? (string) $row['venue_url']
            : null,
        'image_url' => isset($row['image_url']) && $row['image_url'] !== null && $row['image_url'] !== ''
            ? (string) $row['image_url']
            : null,
        'committee_id' => isset($row['committee_id']) && $row['committee_id'] !== null && $row['committee_id'] !== ''
            ? (string) $row['committee_id']
            : null,
        'committee_name' => isset($row['committee_name']) && $row['committee_name'] !== null && $row['committee_name'] !== ''
            ? (string) $row['committee_name']
            : null,
        'event_kind' => isset($row['event_kind']) && $row['event_kind'] !== null
            ? (string) $row['event_kind']
            : 'standalone',
        'parent_event_id' => isset($row['parent_event_id']) && $row['parent_event_id'] !== null && $row['parent_event_id'] !== ''
            ? (string) $row['parent_event_id']
            : null,
        'parent_event_title' => isset($row['parent_event_title']) && $row['parent_event_title'] !== null && $row['parent_event_title'] !== ''
            ? (string) $row['parent_event_title']
            : null,
        'team_mode' => isset($row['team_mode']) && $row['team_mode'] !== null
            ? (string) $row['team_mode']
            : 'solo',
        'team_min_size' => isset($row['team_min_size']) && $row['team_min_size'] !== null
            ? (int) $row['team_min_size']
            : 1,
        'team_max_size' => isset($row['team_max_size']) && $row['team_max_size'] !== null
            ? (int) $row['team_max_size']
            : 1,
        'capacity' => $totalCapacity,
        'sold_count' => $totalSold,
        'remaining_seats' => max(0, $totalCapacity - $totalSold),
        'max_tickets_per_user' => isset($row['max_tickets_per_user']) && $row['max_tickets_per_user'] !== null
            ? (int) $row['max_tickets_per_user']
            : 5,
        'category_tags' => unitik_decode_tags_json($row['category_tags_json'] ?? '[]'),
        'page_views' => isset($row['page_views']) && $row['page_views'] !== null
            ? (int) $row['page_views']
            : 0,
        'organizer_name' => isset($row['organizer_name']) && $row['organizer_name'] !== null
            ? (string) $row['organizer_name']
            : 'Campus',
        'can_manage' => $canManage,
        'tiers' => $tiers,
    ];
}

/**
 * @return array<string, mixed>|null
 */
function unitik_find_event(string $id): ?array
{
    $stmt = db()->prepare(
        "SELECT e.id, e.title, e.description, e.event_date, e.organizer_id, e.venue_id,
                e.image_url, e.max_tickets_per_user, e.committee_id,
                e.event_kind, e.parent_event_id, e.team_mode, e.team_min_size, e.team_max_size,
                COALESCE(to_json(e.category_tags), '[]'::json) AS category_tags_json,
                COALESCE(e.page_views, 0) AS page_views,
                v.venue_name AS venue, v.venue_url, v.max_capacity AS venue_capacity,
                o.full_name AS organizer_name,
                c.name AS committee_name,
                pe.title AS parent_event_title
         FROM events e
         LEFT JOIN venues v ON v.id = e.venue_id
         LEFT JOIN organizers o ON o.id = e.organizer_id
         LEFT JOIN committees c ON c.id = e.committee_id
         LEFT JOIN events pe ON pe.id = e.parent_event_id
         WHERE e.id = :id
         LIMIT 1"
    );
    $stmt->execute(['id' => $id]);
    $row = $stmt->fetch();

    return $row === false ? null : $row;
}