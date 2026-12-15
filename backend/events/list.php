<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

unitik_bootstrap(false);
unitik_require_method('GET');

try {
    $user = unitik_require_user();
    $pdo = db();

    $search = isset($_GET['q']) && is_string($_GET['q']) ? trim($_GET['q']) : '';
    if (strlen($search) > 100) {
        $search = substr($search, 0, 100);
    }

    $tagFilter = isset($_GET['tag']) && is_string($_GET['tag']) ? trim($_GET['tag']) : '';
    if (strlen($tagFilter) > 40) {
        $tagFilter = substr($tagFilter, 0, 40);
    }

    $whenFilter = isset($_GET['when']) && is_string($_GET['when'])
        ? strtolower(trim($_GET['when']))
        : 'all';
    if (!in_array($whenFilter, ['all', 'upcoming', 'week', 'past'], true)) {
        $whenFilter = 'all';
    }

    $sort = isset($_GET['sort']) && is_string($_GET['sort'])
        ? strtolower(trim($_GET['sort']))
        : 'date_asc';

    $orderSql = match ($sort) {
        'date_desc' => 'e.event_date DESC NULLS LAST',
        'popular' => 'COALESCE(e.page_views, 0) DESC, e.event_date ASC NULLS LAST',
        'newest' => 'e.created_at DESC NULLS LAST, e.event_date ASC NULLS LAST',
        default => 'e.event_date ASC NULLS LAST',
    };

    $whereClauses = [];
    $params = [];

    if ($user['role'] === 'student') {
        $whereClauses[] = 'NOT EXISTS (
            SELECT 1
            FROM students st
            JOIN committee_college_blacklist ccb ON ccb.college_id = st.college_id
            WHERE st.id = :student_id
              AND st.college_id IS NOT NULL
              AND (
                  (e.committee_id IS NOT NULL AND ccb.committee_id = e.committee_id)
                  OR (pe.committee_id IS NOT NULL AND ccb.committee_id = pe.committee_id)
              )
        )';
        $params['student_id'] = $user['id'];
    }

    if ($search !== '') {
        $pattern = '%' . $search . '%';
        $whereClauses[] = "(
            e.title ILIKE :q_title
            OR COALESCE(e.description, '') ILIKE :q_desc
            OR COALESCE(v.venue_name, '') ILIKE :q_venue
            OR COALESCE(o.full_name, '') ILIKE :q_org
            OR COALESCE(c.name, '') ILIKE :q_comm
            OR array_to_string(COALESCE(e.category_tags, ARRAY[]::TEXT[]), ' ') ILIKE :q_tags
        )";
        $params['q_title'] = $pattern;
        $params['q_desc'] = $pattern;
        $params['q_venue'] = $pattern;
        $params['q_org'] = $pattern;
        $params['q_comm'] = $pattern;
        $params['q_tags'] = $pattern;
    }

    if ($tagFilter !== '') {
        $whereClauses[] = "EXISTS (
            SELECT 1
            FROM unnest(COALESCE(e.category_tags, ARRAY[]::TEXT[])) AS ct
            WHERE lower(ct) = lower(:tag_filter)
        )";
        $params['tag_filter'] = $tagFilter;
    }

    if ($whenFilter === 'upcoming') {
        $whereClauses[] = 'e.event_date >= CURRENT_TIMESTAMP';
    } elseif ($whenFilter === 'week') {
        $whereClauses[] = "e.event_date >= CURRENT_TIMESTAMP AND e.event_date <= CURRENT_TIMESTAMP + INTERVAL '7 days'";
    } elseif ($whenFilter === 'past') {
        $whereClauses[] = 'e.event_date < CURRENT_TIMESTAMP';
    }

    $whereSql = count($whereClauses) > 0 ? ' WHERE ' . implode(' AND ', $whereClauses) : '';

    $stmt = $pdo->prepare(
        "SELECT e.id, e.title, e.description, e.event_date, e.organizer_id,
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
         LEFT JOIN events pe ON pe.id = e.parent_event_id"
        . $whereSql
        . ' ORDER BY ' . $orderSql
    );
    $stmt->execute($params);

    $rows = [];
    $eventIds = [];
    foreach ($stmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $rows[] = $row;
        $eventIds[] = (string) $row['id'];
    }

    $tiersMap = unitik_fetch_tiers_for_events($eventIds);

    $events = [];
    $tagSet = [];
    foreach ($rows as $row) {
        $eid = (string) $row['id'];
        $payload = unitik_event_payload(
            $row,
            unitik_can_manage_event($user, (string) ($row['organizer_id'] ?? '')),
            $tiersMap[$eid] ?? []
        );
        foreach ($payload['category_tags'] as $t) {
            $tagSet[strtolower($t)] = $t;
        }
        $events[] = $payload;
    }

    $availableTags = array_values($tagSet);
    natcasesort($availableTags);
    $availableTags = array_values($availableTags);

    unitik_json(200, [
        'ok' => true,
        'events' => $events,
        'available_tags' => $availableTags,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Events could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}