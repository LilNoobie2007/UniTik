<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method !== 'GET' && $method !== 'POST') {
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

$body = $method === 'GET' ? unitik_bootstrap(false, false) : unitik_bootstrap(true, true);

/**
 * Checks whether an actor can create/edit/cancel schedules or mark manual attendance for a department.
 *
 * @param array<string, mixed> $actor
 */
function unitik_actor_can_manage_schedule(array $actor, ?string $deptId): bool
{
    if (!empty($actor['must_change_password'])) {
        return false;
    }

    if (!empty($actor['is_owner'])) {
        return true;
    }

    $rank = (string) ($actor['rank'] ?? '');
    if ($rank === 'chairperson' || $rank === 'director') {
        return true;
    }

    if (($rank === 'vcp' || $rank === 'head') && $deptId !== null) {
        return in_array(strtolower($deptId), $actor['department_ids'] ?? [], true);
    }

    return false;
}

/**
 * Checks whether an actor is allowed to view a schedule.
 *
 * @param array<string, mixed> $actor
 */
function unitik_actor_can_view_schedule(array $actor, ?string $deptId): bool
{
    if (!empty($actor['is_owner']) || !empty($actor['is_admin'])) {
        return true;
    }

    $rank = (string) ($actor['rank'] ?? '');
    if ($rank === 'chairperson' || $rank === 'director') {
        return true;
    }

    if ($deptId === null) {
        return true;
    }

    return in_array(strtolower($deptId), $actor['department_ids'] ?? [], true);
}

function unitik_generate_room_pin(): string
{
    return (string) random_int(1000, 9999);
}

/**
 * Hydrates all visible schedules + attendance records for a committee in a single query.
 *
 * @param array<string, mixed> $actor
 * @param array<string, mixed> $user
 * @return array{schedules: list<array<string, mixed>>, permissions: array<string, mixed>}
 */
function unitik_fetch_committee_schedules(PDO $pdo, string $committeeId, array $actor, array $user): array
{
    $stmt = $pdo->prepare(
        "SELECT
            cs.id,
            cs.committee_id,
            cs.department_id,
            cd.name AS department_name,
            cs.session_type,
            cs.title,
            cs.description,
            cs.room_location,
            cs.starts_at,
            cs.ends_at,
            cs.geofence_lat,
            cs.geofence_lng,
            cs.geofence_radius_m,
            cs.room_pin,
            cs.status,
            cs.created_by_kind,
            cs.created_by_id,
            cs.created_at,
            COALESCE((
                SELECT json_agg(
                    json_build_object(
                        'id', ca.id,
                        'student_id', ca.student_id,
                        'full_name', s.full_name,
                        'roll_number', s.roll_number,
                        'status', ca.status,
                        'method', ca.method,
                        'distance_m', ca.distance_m,
                        'accuracy_m', ca.accuracy_m,
                        'checked_in_at', ca.checked_in_at
                    )
                    ORDER BY ca.checked_in_at DESC
                )
                FROM committee_attendance ca
                JOIN students s ON s.id = ca.student_id
                WHERE ca.schedule_id = cs.id
            ), '[]'::json) AS attendance_json
         FROM committee_schedules cs
         LEFT JOIN committee_departments cd ON cd.id = cs.department_id
         WHERE cs.committee_id = :committee_id
         ORDER BY cs.starts_at DESC, cs.created_at DESC"
    );
    $stmt->execute(['committee_id' => $committeeId]);

    $nowTs = time();
    $userIdLower = strtolower((string) $user['id']);
    $schedules = [];

    foreach ($stmt->fetchAll() as $row) {
        if (!is_array($row)) {
            continue;
        }
        $deptId = $row['department_id'] !== null ? strtolower((string) $row['department_id']) : null;
        if (!unitik_actor_can_view_schedule($actor, $deptId)) {
            continue;
        }

        $attendanceRaw = json_decode((string) ($row['attendance_json'] ?? '[]'), true);
        $attendance = [];
        $myAttendance = null;
        $presentCount = 0;
        $lateCount = 0;

        if (is_array($attendanceRaw)) {
            foreach ($attendanceRaw as $aRow) {
                if (!is_array($aRow)) {
                    continue;
                }
                $aStatus = (string) ($aRow['status'] ?? 'present');
                if ($aStatus === 'present') {
                    $presentCount++;
                } elseif ($aStatus === 'late') {
                    $lateCount++;
                }

                $entry = [
                    'id' => (string) $aRow['id'],
                    'student_id' => (string) $aRow['student_id'],
                    'full_name' => (string) $aRow['full_name'],
                    'roll_number' => isset($aRow['roll_number']) && $aRow['roll_number'] !== null
                        ? (string) $aRow['roll_number']
                        : null,
                    'status' => $aStatus,
                    'method' => (string) ($aRow['method'] ?? 'geofence'),
                    'distance_m' => isset($aRow['distance_m']) && $aRow['distance_m'] !== null
                        ? (int) $aRow['distance_m']
                        : null,
                    'accuracy_m' => isset($aRow['accuracy_m']) && $aRow['accuracy_m'] !== null
                        ? (int) $aRow['accuracy_m']
                        : null,
                    'checked_in_at' => (string) $aRow['checked_in_at'],
                ];

                if (strtolower($entry['student_id']) === $userIdLower) {
                    $myAttendance = $entry;
                }
                $attendance[] = $entry;
            }
        }

        $startTs = strtotime((string) $row['starts_at']) ?: 0;
        $endTs = strtotime((string) $row['ends_at']) ?: 0;
        $rowStatus = (string) $row['status'];

        $windowState = 'upcoming';
        if ($rowStatus === 'cancelled') {
            $windowState = 'cancelled';
        } elseif ($endTs > 0 && $nowTs > $endTs) {
            $windowState = 'ended';
        } elseif ($startTs > 0 && $nowTs >= ($startTs - 1800) && $nowTs <= $endTs) {
            $windowState = 'open';
        }

        $canManage = unitik_actor_can_manage_schedule($actor, $deptId);
        $canCheckIn = $actor['kind'] === 'student'
            && empty($actor['must_change_password'])
            && $windowState === 'open';
        $rawPin = isset($row['room_pin']) && $row['room_pin'] !== null && trim((string) $row['room_pin']) !== ''
            ? trim((string) $row['room_pin'])
            : null;

        $schedules[] = [
            'id' => (string) $row['id'],
            'committee_id' => (string) $row['committee_id'],
            'department_id' => $deptId,
            'department_name' => $row['department_name'] !== null ? (string) $row['department_name'] : null,
            'session_type' => ($row['session_type'] ?? 'meeting') === 'task' ? 'task' : 'meeting',
            'title' => (string) $row['title'],
            'description' => $row['description'] !== null ? (string) $row['description'] : null,
            'room_location' => (string) $row['room_location'],
            'starts_at' => (string) $row['starts_at'],
            'ends_at' => (string) $row['ends_at'],
            'geofence_lat' => $row['geofence_lat'] !== null ? (float) $row['geofence_lat'] : null,
            'geofence_lng' => $row['geofence_lng'] !== null ? (float) $row['geofence_lng'] : null,
            'geofence_radius_m' => (int) ($row['geofence_radius_m'] ?? 150),
            'has_geofence' => $row['geofence_lat'] !== null && $row['geofence_lng'] !== null,
            'has_pin' => $rawPin !== null,
            // Only expose the actual 4-digit PIN to actors who can manage this session
            'room_pin' => $canManage ? $rawPin : null,
            'status' => $rowStatus,
            'window_state' => $windowState,
            'can_manage' => $canManage,
            'can_checkin' => $canCheckIn,
            'present_count' => $presentCount,
            'late_count' => $lateCount,
            'my_attendance' => $myAttendance,
            'attendance' => $canManage ? $attendance : ($myAttendance !== null ? [$myAttendance] : []),
            'created_at' => (string) $row['created_at'],
        ];
    }

    $rank = (string) ($actor['rank'] ?? '');
    $canScheduleAll = !empty($actor['is_owner']) || $rank === 'chairperson' || $rank === 'director';
    $canCreate = empty($actor['must_change_password'])
        && ($canScheduleAll || (($rank === 'vcp' || $rank === 'head') && count($actor['department_ids'] ?? []) > 0));

    return [
        'schedules' => $schedules,
        'permissions' => [
            'can_create' => $canCreate,
            'can_schedule_all' => $canScheduleAll,
            'schedulable_department_ids' => $actor['department_ids'] ?? [],
        ],
    ];
}

try {
    $user = unitik_require_user();
    $pdo = db();

    if ($method === 'GET') {
        $committeeId = isset($_GET['committee_id']) && is_string($_GET['committee_id'])
            ? strtolower(trim($_GET['committee_id']))
            : '';

        if (!unitik_is_uuid($committeeId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id query parameter is required.']);
        }

        $actor = unitik_committee_actor($pdo, $user, $committeeId);
        if ($actor === null) {
            unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this committee.']);
        }
        if (!empty($actor['must_change_password'])) {
            unitik_json(403, ['ok' => false, 'error' => 'Complete your first-login password setup first.']);
        }

        $data = unitik_fetch_committee_schedules($pdo, $committeeId, $actor, $user);
        unitik_json(200, [
            'ok' => true,
            'schedules' => $data['schedules'],
            'permissions' => $data['permissions'],
        ]);
    }

    // POST mutations
    unitik_rate_limit('committee_schedule', 30, 600, $user['id']);

    $action = isset($body['action']) && is_string($body['action'])
        ? strtolower(trim($body['action']))
        : 'create';
    $committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
        ? strtolower(trim($body['committee_id']))
        : '';

    if (!unitik_is_uuid($committeeId)) {
        unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id is required.']);
    }

    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null) {
        unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this committee.']);
    }
    if (!empty($actor['must_change_password'])) {
        unitik_json(403, ['ok' => false, 'error' => 'Complete your first-login password setup first.']);
    }

    if ($action === 'create') {
        $sessionType = isset($body['session_type']) && is_string($body['session_type'])
            ? strtolower(trim($body['session_type']))
            : 'meeting';
        if (!in_array($sessionType, ['meeting', 'task'], true)) {
            unitik_json(400, ['ok' => false, 'error' => 'session_type must be meeting or task.']);
        }

        $title = isset($body['title']) && is_string($body['title']) ? trim($body['title']) : '';
        $description = isset($body['description']) && is_string($body['description']) ? trim($body['description']) : '';
        $roomLocation = isset($body['room_location']) && is_string($body['room_location']) ? trim($body['room_location']) : '';
        $rawDeptId = isset($body['department_id']) && is_string($body['department_id'])
            ? strtolower(trim($body['department_id']))
            : '';
        $startsRaw = isset($body['starts_at']) && is_string($body['starts_at']) ? trim($body['starts_at']) : '';
        $endsRaw = isset($body['ends_at']) && is_string($body['ends_at']) ? trim($body['ends_at']) : '';

        if ($title === '' || strlen($title) < 2 || strlen($title) > 140) {
            unitik_json(400, ['ok' => false, 'error' => 'Session title must be 2–140 characters.']);
        }
        if ($roomLocation === '' || strlen($roomLocation) > 120) {
            unitik_json(400, ['ok' => false, 'error' => 'Room or campus location is required (max 120 chars).']);
        }
        if (strlen($description) > 1500) {
            unitik_json(400, ['ok' => false, 'error' => 'Description must be 1500 characters or fewer.']);
        }

        $deptId = $rawDeptId !== '' ? $rawDeptId : null;
        if ($deptId !== null) {
            unitik_verify_committee_departments($pdo, $committeeId, [$deptId]);
        }

        if (!unitik_actor_can_manage_schedule($actor, $deptId)) {
            unitik_json(403, [
                'ok' => false,
                'error' => $deptId === null
                    ? 'Only Teacher-in-Charge, Chairperson, or Director can schedule committee-wide sessions.'
                    : 'You can only create schedules inside departments assigned to you.',
            ]);
        }

        try {
            $startsDt = new DateTimeImmutable($startsRaw);
            $endsDt = new DateTimeImmutable($endsRaw);
        } catch (Throwable) {
            unitik_json(400, ['ok' => false, 'error' => 'Valid start and end timestamps are required.']);
        }

        if ($endsDt <= $startsDt) {
            unitik_json(400, ['ok' => false, 'error' => 'End time must be after start time.']);
        }

        $lat = null;
        $lng = null;
        $hasLat = isset($body['geofence_lat']) && $body['geofence_lat'] !== '' && $body['geofence_lat'] !== null;
        $hasLng = isset($body['geofence_lng']) && $body['geofence_lng'] !== '' && $body['geofence_lng'] !== null;

        if ($hasLat || $hasLng) {
            if (!$hasLat || !$hasLng || !is_numeric($body['geofence_lat']) || !is_numeric($body['geofence_lng'])) {
                unitik_json(400, ['ok' => false, 'error' => 'Provide both valid latitude and longitude for geofencing.']);
            }
            $lat = (float) $body['geofence_lat'];
            $lng = (float) $body['geofence_lng'];
            if ($lat < -90 || $lat > 90 || $lng < -180 || $lng > 180) {
                unitik_json(400, ['ok' => false, 'error' => 'Geofence coordinates are out of valid GPS range.']);
            }
        }

        $radius = isset($body['geofence_radius_m']) && is_numeric($body['geofence_radius_m'])
            ? (int) $body['geofence_radius_m']
            : 150;
        if ($radius < 25 || $radius > 5000) {
            unitik_json(400, ['ok' => false, 'error' => 'Geofence radius must be between 25m and 5000m.']);
        }

        // Room PIN: enabled by default (auto-generates 4 digits unless custom 4-digit PIN is supplied)
        $enablePin = !array_key_exists('enable_pin', $body) || unitik_to_bool($body['enable_pin']);
        $roomPin = null;
        if ($enablePin) {
            $customPin = isset($body['room_pin']) && is_string($body['room_pin']) ? trim($body['room_pin']) : '';
            if ($customPin !== '') {
                if (preg_match('/^\d{4}$/', $customPin) !== 1) {
                    unitik_json(400, ['ok' => false, 'error' => 'Custom room PIN must be exactly 4 digits.']);
                }
                $roomPin = $customPin;
            } else {
                $roomPin = unitik_generate_room_pin();
            }
        }

        $ins = $pdo->prepare(
            "INSERT INTO committee_schedules (
                id, committee_id, department_id, session_type, title, description, room_location,
                starts_at, ends_at, geofence_lat, geofence_lng, geofence_radius_m, room_pin,
                status, created_by_kind, created_by_id
             )
             VALUES (
                gen_random_uuid(), :committee_id, :department_id, :session_type, :title, :description, :room_location,
                :starts_at, :ends_at, :geofence_lat, :geofence_lng, :geofence_radius_m, :room_pin,
                'scheduled', :created_by_kind, :created_by_id
             )
             RETURNING id"
        );
        $ins->execute([
            'committee_id' => $committeeId,
            'department_id' => $deptId,
            'session_type' => $sessionType,
            'title' => $title,
            'description' => $description !== '' ? $description : null,
            'room_location' => $roomLocation,
            'starts_at' => $startsDt->format(DateTimeInterface::ATOM),
            'ends_at' => $endsDt->format(DateTimeInterface::ATOM),
            'geofence_lat' => $lat,
            'geofence_lng' => $lng,
            'geofence_radius_m' => $radius,
            'room_pin' => $roomPin,
            'created_by_kind' => $actor['kind'],
            'created_by_id' => $user['id'],
        ]);

        $pinNote = $roomPin !== null ? " Room PIN: {$roomPin}." : '';
        $data = unitik_fetch_committee_schedules($pdo, $committeeId, $actor, $user);
        unitik_json(201, [
            'ok' => true,
            'message' => ucfirst($sessionType) . ' scheduled successfully.' . $pinNote,
            'schedules' => $data['schedules'],
            'permissions' => $data['permissions'],
        ]);
    }

    if ($action === 'cancel' || $action === 'restore' || $action === 'delete' || $action === 'rotate_pin') {
        $scheduleId = isset($body['schedule_id']) && is_string($body['schedule_id'])
            ? strtolower(trim($body['schedule_id']))
            : '';
        if (!unitik_is_uuid($scheduleId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid schedule_id is required.']);
        }

        $sStmt = $pdo->prepare(
            'SELECT id, department_id FROM committee_schedules WHERE id = :id AND committee_id = :committee_id LIMIT 1'
        );
        $sStmt->execute([
            'id' => $scheduleId,
            'committee_id' => $committeeId,
        ]);
        $sched = $sStmt->fetch();
        if ($sched === false) {
            unitik_json(404, ['ok' => false, 'error' => 'Schedule not found in this committee.']);
        }

        $schedDept = $sched['department_id'] !== null ? strtolower((string) $sched['department_id']) : null;
        if (!unitik_actor_can_manage_schedule($actor, $schedDept)) {
            unitik_json(403, ['ok' => false, 'error' => 'You do not have permission to modify this schedule.']);
        }

        if ($action === 'delete') {
            $del = $pdo->prepare('DELETE FROM committee_schedules WHERE id = :id');
            $del->execute(['id' => $scheduleId]);
            $msg = 'Schedule deleted.';
        } elseif ($action === 'rotate_pin') {
            $newPin = unitik_generate_room_pin();
            $upd = $pdo->prepare('UPDATE committee_schedules SET room_pin = :pin WHERE id = :id');
            $upd->execute([
                'pin' => $newPin,
                'id' => $scheduleId,
            ]);
            $msg = "Fresh 4-digit Room PIN generated: {$newPin}.";
        } else {
            $nextStatus = $action === 'cancel' ? 'cancelled' : 'scheduled';
            $upd = $pdo->prepare('UPDATE committee_schedules SET status = :status WHERE id = :id');
            $upd->execute([
                'status' => $nextStatus,
                'id' => $scheduleId,
            ]);
            $msg = $action === 'cancel' ? 'Session cancelled.' : 'Session restored.';
        }

        $data = unitik_fetch_committee_schedules($pdo, $committeeId, $actor, $user);
        unitik_json(200, [
            'ok' => true,
            'message' => $msg,
            'schedules' => $data['schedules'],
            'permissions' => $data['permissions'],
        ]);
    }

    unitik_json(400, ['ok' => false, 'error' => 'Unsupported schedule action.']);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Schedule request could not be processed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}