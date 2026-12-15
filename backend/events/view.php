<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

const UNITIK_VIEW_DEDUPE_SECONDS = 300;

$rawIds = [];
if (isset($body['event_ids']) && is_array($body['event_ids'])) {
    $rawIds = $body['event_ids'];
} elseif (isset($body['event_id']) && is_string($body['event_id'])) {
    $rawIds = [$body['event_id']];
}

$eventIds = [];
foreach ($rawIds as $raw) {
    if (!is_string($raw)) {
        continue;
    }
    $clean = strtolower(trim($raw));
    if (unitik_is_uuid($clean) && !in_array($clean, $eventIds, true)) {
        $eventIds[] = $clean;
    }
    if (count($eventIds) >= 12) {
        break;
    }
}

if (count($eventIds) === 0) {
    unitik_json(400, ['ok' => false, 'error' => 'At least one valid event_id is required.']);
}

try {
    $user = unitik_require_user();
    unitik_rate_limit('event_view', 60, 60, $user['id']);

    $now = time();
    if (!isset($_SESSION['unitik_viewed_events']) || !is_array($_SESSION['unitik_viewed_events'])) {
        $_SESSION['unitik_viewed_events'] = [];
    }

    // Prune expired view dedupe timestamps to keep session compact
    foreach ($_SESSION['unitik_viewed_events'] as $eid => $ts) {
        if (!is_int($ts) || ($now - $ts) > UNITIK_VIEW_DEDUPE_SECONDS) {
            unset($_SESSION['unitik_viewed_events'][$eid]);
        }
    }

    $toIncrement = [];
    foreach ($eventIds as $eid) {
        $lastTs = $_SESSION['unitik_viewed_events'][$eid] ?? null;
        if (is_int($lastTs) && ($now - $lastTs) < UNITIK_VIEW_DEDUPE_SECONDS) {
            continue;
        }
        $toIncrement[] = $eid;
    }

    $updatedViews = [];
    if (count($toIncrement) > 0) {
        $pdo = db();
        $placeholders = implode(', ', array_fill(0, count($toIncrement), '?'));

        if ($user['role'] === 'student') {
            $stmt = $pdo->prepare(
                "UPDATE events
                 SET page_views = COALESCE(page_views, 0) + 1
                 WHERE id IN ({$placeholders})
                 RETURNING id, page_views"
            );
            $stmt->execute($toIncrement);
        } else {
            // Planners/admins don't inflate view counts on their own published events
            $stmt = $pdo->prepare(
                "UPDATE events
                 SET page_views = COALESCE(page_views, 0) + 1
                 WHERE id IN ({$placeholders})
                   AND organizer_id <> ?
                 RETURNING id, page_views"
            );
            $stmt->execute(array_merge($toIncrement, [$user['id']]));
        }

        foreach ($stmt->fetchAll() as $row) {
            if (!is_array($row) || !isset($row['id'])) {
                continue;
            }
            $eid = strtolower((string) $row['id']);
            $updatedViews[$eid] = (int) ($row['page_views'] ?? 0);
            $_SESSION['unitik_viewed_events'][$eid] = $now;
        }
    }

    unitik_json(200, [
        'ok' => true,
        'incremented' => array_keys($updatedViews),
        'views' => $updatedViews,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Page view could not be recorded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}