<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/common.php';

unitik_bootstrap(false);
unitik_require_method('GET');

/**
 * Neutralizes spreadsheet formula injection (CSV injection) before RFC-4180 quoting.
 */
function unitik_csv_safe(mixed $value): string
{
    $text = $value === null ? '' : (string) $value;
    if ($text !== '' && in_array($text[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
        return "'" . $text;
    }
    return $text;
}

function unitik_csv_slug(string $value): string
{
    $slug = strtolower(trim(preg_replace('/[^A-Za-z0-9]+/', '-', $value) ?? 'event', '-'));
    return $slug !== '' ? substr($slug, 0, 48) : 'event';
}

try {
    $user = unitik_require_planner();
    unitik_rate_limit('export_roster', 20, 300, $user['id']);

    $pdo = db();

    $selectedEventId = isset($_GET['event_id']) && is_string($_GET['event_id']) && trim($_GET['event_id']) !== ''
        ? strtolower(trim($_GET['event_id']))
        : null;
    if ($selectedEventId !== null && !unitik_is_uuid($selectedEventId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid event_id parameter.']);
    }

    $scope = isset($_GET['scope']) && is_string($_GET['scope'])
        ? strtolower(trim($_GET['scope']))
        : 'attendees';
    if ($scope !== 'attendees' && $scope !== 'waitlist') {
        $scope = 'attendees';
    }

    $statusFilter = isset($_GET['status']) && is_string($_GET['status'])
        ? strtolower(trim($_GET['status']))
        : 'all';
    if (!in_array($statusFilter, ['all', 'checked_in', 'pending'], true)) {
        $statusFilter = 'all';
    }

    $search = isset($_GET['q']) && is_string($_GET['q']) ? trim($_GET['q']) : '';
    if (strlen($search) > 100) {
        $search = substr($search, 0, 100);
    }

    $eventLabel = 'all-events';
    if ($selectedEventId !== null) {
        $targetEvent = unitik_find_event($selectedEventId);
        if ($targetEvent === null) {
            unitik_json(404, ['ok' => false, 'error' => 'Event not found.']);
        }
        if (!unitik_can_manage_event($user, (string) ($targetEvent['organizer_id'] ?? ''))) {
            unitik_json(403, ['ok' => false, 'error' => 'You can only export rosters for events you published.']);
        }
        $scopedIds = [$selectedEventId];
        $eventLabel = unitik_csv_slug((string) ($targetEvent['title'] ?? 'event'));
    } else {
        if ($user['role'] === 'admin') {
            $idStmt = $pdo->prepare('SELECT id FROM events ORDER BY event_date ASC NULLS LAST');
            $idStmt->execute();
        } else {
            $idStmt = $pdo->prepare('SELECT id FROM events WHERE organizer_id = :organizer_id ORDER BY event_date ASC NULLS LAST');
            $idStmt->execute(['organizer_id' => $user['id']]);
        }
        $scopedIds = [];
        foreach ($idStmt->fetchAll() as $row) {
            if (is_array($row) && isset($row['id'])) {
                $scopedIds[] = strtolower((string) $row['id']);
            }
        }
    }

    $rowsToWrite = [];
    $headers = [];

    if ($scope === 'waitlist') {
        $headers = [
            'Queue Position',
            'Event Title',
            'Tier Name',
            'Student Name',
            'Roll Number',
            'Email',
            'College',
            'College Code',
            'Team Name',
            'Joined At',
        ];

        if (count($scopedIds) > 0) {
            $ph = implode(', ', array_fill(0, count($scopedIds), '?'));
            $wlConditions = ['r.event_id IN (' . $ph . ')'];
            $wlParams = $scopedIds;

            if ($search !== '') {
                $pattern = '%' . $search . '%';
                $wlConditions[] = "(
                    s.full_name ILIKE ?
                    OR s.email ILIKE ?
                    OR COALESCE(s.roll_number, '') ILIKE ?
                    OR COALESCE(r.team_name, '') ILIKE ?
                    OR COALESCE(col.name, '') ILIKE ?
                    OR COALESCE(col.short_code, '') ILIKE ?
                    OR e.title ILIKE ?
                    OR tt.name ILIKE ?
                )";
                $wlParams = array_merge($wlParams, array_fill(0, 8, $pattern));
            }

            $stmt = $pdo->prepare(
                "WITH ranked AS (
                    SELECT w.id, w.event_id, w.tier_id, w.student_id, w.team_name, w.created_at,
                           ROW_NUMBER() OVER (PARTITION BY w.tier_id ORDER BY w.created_at ASC, w.id ASC) AS queue_position
                    FROM ticket_waitlist w
                    WHERE w.status = 'waiting'
                )
                SELECT r.queue_position, e.title AS event_title, tt.name AS tier_name,
                       s.full_name AS student_name, s.roll_number, s.email AS student_email,
                       col.name AS college_name, col.short_code AS college_short_code,
                       r.team_name, r.created_at AS joined_at
                FROM ranked r
                JOIN events e ON e.id = r.event_id
                JOIN ticket_tiers tt ON tt.id = r.tier_id
                JOIN students s ON s.id = r.student_id
                LEFT JOIN colleges col ON col.id = s.college_id
                WHERE " . implode(' AND ', $wlConditions) . '
                ORDER BY e.event_date ASC NULLS LAST, tt.sort_order ASC, r.queue_position ASC'
            );
            $stmt->execute($wlParams);

            foreach ($stmt->fetchAll() as $row) {
                if (!is_array($row)) {
                    continue;
                }
                $rowsToWrite[] = [
                    '#' . (int) ($row['queue_position'] ?? 1),
                    unitik_csv_safe($row['event_title'] ?? ''),
                    unitik_csv_safe($row['tier_name'] ?? ''),
                    unitik_csv_safe($row['student_name'] ?? ''),
                    unitik_csv_safe($row['roll_number'] ?? ''),
                    unitik_csv_safe($row['student_email'] ?? ''),
                    unitik_csv_safe($row['college_name'] ?? ''),
                    unitik_csv_safe($row['college_short_code'] ?? ''),
                    unitik_csv_safe($row['team_name'] ?? ''),
                    unitik_csv_safe($row['joined_at'] ?? ''),
                ];
            }
        }
    } else {
        $headers = [
            'Ticket Code',
            'Event Title',
            'Event Kind',
            'Tier Name',
            'Price (INR)',
            'Student Name',
            'Roll Number',
            'Email',
            'College',
            'College Code',
            'Team Name',
            'Check-In Status',
            'Scanned At',
            'Scanned Gate',
            'Auto Gate Pass',
            'Registered At',
        ];

        if (count($scopedIds) > 0) {
            $ph = implode(', ', array_fill(0, count($scopedIds), '?'));
            $conditions = [];
            $filterParams = [];

            if ($statusFilter === 'checked_in') {
                $conditions[] = 'is_checked_in = TRUE';
            } elseif ($statusFilter === 'pending') {
                $conditions[] = 'is_checked_in = FALSE';
            }

            if ($search !== '') {
                $pattern = '%' . $search . '%';
                $conditions[] = "(
                    student_name ILIKE ?
                    OR student_email ILIKE ?
                    OR COALESCE(roll_number, '') ILIKE ?
                    OR COALESCE(team_name, '') ILIKE ?
                    OR COALESCE(college_name, '') ILIKE ?
                    OR COALESCE(college_short_code, '') ILIKE ?
                    OR ticket_code ILIKE ?
                    OR event_title ILIKE ?
                    OR tier_name ILIKE ?
                )";
                $filterParams = array_fill(0, 9, $pattern);
            }

            $whereSql = count($conditions) > 0 ? ' WHERE ' . implode(' AND ', $conditions) : '';

            $stmt = $pdo->prepare(
                "WITH registrations AS (
                    SELECT
                        t.event_id,
                        e.title AS event_title,
                        COALESCE(e.event_kind, 'standalone') AS event_kind,
                        UPPER(t.ticket_hash) AS ticket_code,
                        COALESCE(tt.name, 'General Admission') AS tier_name,
                        COALESCE(tt.price, 0) AS tier_price,
                        CAST(t.team_name AS text) AS team_name,
                        FALSE AS is_auto_gate,
                        COALESCE(t.scan_status, FALSE) AS is_checked_in,
                        CAST(NULL AS text) AS scanned_at,
                        CAST(NULL AS text) AS scanned_gate,
                        t.issued_at AS registered_at,
                        s.full_name AS student_name,
                        s.email AS student_email,
                        CAST(s.roll_number AS text) AS roll_number,
                        CAST(col.name AS text) AS college_name,
                        CAST(col.short_code AS text) AS college_short_code
                    FROM tickets t
                    JOIN events e ON e.id = t.event_id
                    JOIN students s ON s.id = COALESCE(t.student_id, t.user_id)
                    LEFT JOIN colleges col ON col.id = s.college_id
                    LEFT JOIN ticket_tiers tt ON tt.id = t.tier_id
                    WHERE COALESCE(e.event_kind, 'standalone') = 'standalone'
                      AND t.event_id IN ({$ph})

                    UNION ALL

                    SELECT
                        te.event_id,
                        e.title AS event_title,
                        COALESCE(e.event_kind, 'sub_event') AS event_kind,
                        UPPER(t.ticket_hash) AS ticket_code,
                        COALESCE(
                            tt.name,
                            CASE WHEN te.is_auto_gate THEN 'Complimentary Gate Pass' ELSE 'General Admission' END
                        ) AS tier_name,
                        COALESCE(tt.price, 0) AS tier_price,
                        CAST(te.team_name AS text) AS team_name,
                        COALESCE(te.is_auto_gate, FALSE) AS is_auto_gate,
                        COALESCE(te.scan_status, FALSE) AS is_checked_in,
                        CAST(te.scanned_at AS text) AS scanned_at,
                        CAST(te.scanned_gate AS text) AS scanned_gate,
                        te.granted_at AS registered_at,
                        s.full_name AS student_name,
                        s.email AS student_email,
                        CAST(s.roll_number AS text) AS roll_number,
                        CAST(col.name AS text) AS college_name,
                        CAST(col.short_code AS text) AS college_short_code
                    FROM ticket_entitlements te
                    JOIN tickets t ON t.id = te.ticket_id
                    JOIN events e ON e.id = te.event_id
                    JOIN students s ON s.id = COALESCE(t.student_id, t.user_id)
                    LEFT JOIN colleges col ON col.id = s.college_id
                    LEFT JOIN ticket_tiers tt ON tt.id = te.tier_id
                    WHERE te.event_id IN ({$ph})
                )
                SELECT *
                FROM registrations"
                . $whereSql
                . ' ORDER BY event_title ASC, student_name ASC, registered_at ASC'
            );
            $stmt->execute(array_merge($scopedIds, $scopedIds, $filterParams));

            foreach ($stmt->fetchAll() as $row) {
                if (!is_array($row)) {
                    continue;
                }
                $checked = unitik_to_bool($row['is_checked_in'] ?? false);
                $autoGate = unitik_to_bool($row['is_auto_gate'] ?? false);
                $rowsToWrite[] = [
                    unitik_csv_safe($row['ticket_code'] ?? ''),
                    unitik_csv_safe($row['event_title'] ?? ''),
                    unitik_csv_safe($row['event_kind'] ?? ''),
                    unitik_csv_safe($row['tier_name'] ?? ''),
                    number_format((float) ($row['tier_price'] ?? 0), 2, '.', ''),
                    unitik_csv_safe($row['student_name'] ?? ''),
                    unitik_csv_safe($row['roll_number'] ?? ''),
                    unitik_csv_safe($row['student_email'] ?? ''),
                    unitik_csv_safe($row['college_name'] ?? ''),
                    unitik_csv_safe($row['college_short_code'] ?? ''),
                    unitik_csv_safe($row['team_name'] ?? ''),
                    $checked ? 'Checked In' : 'Pending',
                    unitik_csv_safe($row['scanned_at'] ?? ''),
                    unitik_csv_safe($row['scanned_gate'] ?? ''),
                    $autoGate ? 'Yes' : 'No',
                    unitik_csv_safe($row['registered_at'] ?? ''),
                ];
            }
        }
    }

    $stamp = gmdate('Ymd-His');
    $filename = "unitik-{$scope}-{$eventLabel}-{$stamp}.csv";

    header('Content-Type: text/csv; charset=utf-8', true);
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store');

    $out = fopen('php://output', 'w');
    if ($out === false) {
        unitik_json(500, ['ok' => false, 'error' => 'Could not stream CSV output.']);
    }

    // UTF-8 BOM for clean Excel rendering
    fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, $headers, ',', '"', '');
    foreach ($rowsToWrite as $csvRow) {
        fputcsv($out, $csvRow, ',', '"', '');
    }
    fclose($out);
    exit;
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Roster export failed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}