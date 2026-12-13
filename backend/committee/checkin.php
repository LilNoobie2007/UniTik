<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

function unitik_haversine_meters(float $lat1, float $lng1, float $lat2, float $lng2): float
{
    $earthRadius = 6371000.0;
    $dLat = deg2rad($lat2 - $lat1);
    $dLng = deg2rad($lng2 - $lng1);
    $a = sin($dLat / 2) ** 2
        + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) ** 2;
    $c = 2 * atan2(sqrt($a), sqrt(max(0.0, 1.0 - $a)));

    return $earthRadius * $c;
}

/**
 * @param array<string, mixed> $actor
 */
function unitik_checkin_can_manage(array $actor, ?string $deptId): bool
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

$action = isset($body['action']) && is_string($body['action'])
    ? strtolower(trim($body['action']))
    : 'geofence';
$scheduleId = isset($body['schedule_id']) && is_string($body['schedule_id'])
    ? strtolower(trim($body['schedule_id']))
    : '';

if (!unitik_is_uuid($scheduleId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid schedule_id is required.']);
}

try {
    $user = unitik_require_user();
    unitik_rate_limit('committee_checkin', 40, 600, $user['id']);

    $pdo = db();

    $sStmt = $pdo->prepare(
        'SELECT id, committee_id, department_id, title, room_location,
                starts_at, ends_at, geofence_lat, geofence_lng, geofence_radius_m, room_pin, status
         FROM committee_schedules
         WHERE id = :id
         LIMIT 1'
    );
    $sStmt->execute(['id' => $scheduleId]);
    $schedule = $sStmt->fetch();
    if ($schedule === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Schedule session not found.']);
    }

    $committeeId = strtolower((string) $schedule['committee_id']);
    $deptId = $schedule['department_id'] !== null ? strtolower((string) $schedule['department_id']) : null;

    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null) {
        unitik_json(403, ['ok' => false, 'error' => 'You are not a member of this committee.']);
    }
    if (!empty($actor['must_change_password'])) {
        unitik_json(403, ['ok' => false, 'error' => 'Complete your first-login password setup first.']);
    }

    // 1. SELF CHECK-IN (HYBRID: GPS GEOFENCE OR 4-DIGIT ROOM PIN)
    if ($action === 'geofence' || $action === 'pin') {
        if ($actor['kind'] !== 'student') {
            unitik_json(400, ['ok' => false, 'error' => 'Only student committee members check in here; use manual roster controls to mark attendance.']);
        }
        if ((string) $schedule['status'] !== 'scheduled') {
            unitik_json(400, ['ok' => false, 'error' => 'Check-in is closed because this session was cancelled.']);
        }

        $rank = (string) ($actor['rank'] ?? '');
        $isCoreWide = $rank === 'chairperson' || $rank === 'director';
        if ($deptId !== null && !$isCoreWide && !in_array($deptId, $actor['department_ids'] ?? [], true)) {
            unitik_json(403, ['ok' => false, 'error' => 'This session is scoped to a different department.']);
        }

        $nowTs = time();
        $startTs = strtotime((string) $schedule['starts_at']) ?: 0;
        $endTs = strtotime((string) $schedule['ends_at']) ?: 0;

        if ($nowTs < ($startTs - 1800)) {
            unitik_json(400, ['ok' => false, 'error' => 'Check-in opens 30 minutes before the session starts.']);
        }
        if ($nowTs > $endTs) {
            unitik_json(400, ['ok' => false, 'error' => 'This session has ended. Ask your Department Head for a manual attendance update.']);
        }

        $userLat = null;
        $userLng = null;
        $distanceM = null;
        $accuracyM = isset($body['accuracy_m']) && is_numeric($body['accuracy_m'])
            ? max(0, (int) round((float) $body['accuracy_m']))
            : null;
        $method = 'self';

        if ($action === 'pin') {
            // Strict per-session rate limit to prevent 4-digit PIN brute-forcing
            unitik_rate_limit('committee_pin_attempt', 8, 300, $user['id'] . '|' . $scheduleId);

            $storedPin = isset($schedule['room_pin']) && $schedule['room_pin'] !== null
                ? trim((string) $schedule['room_pin'])
                : '';
            if ($storedPin === '') {
                unitik_json(400, ['ok' => false, 'error' => 'Room PIN check-in is not enabled for this session. Use GPS check-in instead.']);
            }

            $submittedPin = isset($body['pin']) && is_string($body['pin']) ? trim($body['pin']) : '';
            if (preg_match('/^\d{4}$/', $submittedPin) !== 1) {
                unitik_json(400, ['ok' => false, 'error' => 'Enter the 4-digit Room PIN shared by your session lead.']);
            }
            if (!hash_equals($storedPin, $submittedPin)) {
                unitik_json(403, ['ok' => false, 'error' => 'Incorrect 4-digit Room PIN. Confirm the code on the board or ask your lead.']);
            }

            $method = 'pin';
        } else {
            $hasGeofence = $schedule['geofence_lat'] !== null && $schedule['geofence_lng'] !== null;
            if ($hasGeofence) {
                if (!isset($body['lat'], $body['lng']) || !is_numeric($body['lat']) || !is_numeric($body['lng'])) {
                    unitik_json(400, ['ok' => false, 'error' => 'Enable GPS location access or use the 4-digit Room PIN fallback.']);
                }

                $userLat = (float) $body['lat'];
                $userLng = (float) $body['lng'];
                if ($userLat < -90 || $userLat > 90 || $userLng < -180 || $userLng > 180) {
                    unitik_json(400, ['ok' => false, 'error' => 'Invalid GPS coordinates received.']);
                }

                $targetLat = (float) $schedule['geofence_lat'];
                $targetLng = (float) $schedule['geofence_lng'];
                $radiusM = (int) ($schedule['geofence_radius_m'] ?? 150);
                $distanceM = (int) round(unitik_haversine_meters($userLat, $userLng, $targetLat, $targetLng));

                if ($distanceM > $radiusM) {
                    $pinHint = !empty($schedule['room_pin'])
                        ? ' If indoor GPS drifted, enter the 4-digit Room PIN instead.'
                        : '';
                    unitik_json(403, [
                        'ok' => false,
                        'error' => "Outside room geofence: you are {$distanceM}m away from {$schedule['room_location']} (allowed: {$radiusM}m).{$pinHint}",
                        'distance_m' => $distanceM,
                        'radius_m' => $radiusM,
                    ]);
                }

                $method = 'geofence';
            }
        }

        // Present up to 15 minutes past start time, Late thereafter
        $attStatus = $nowTs > ($startTs + 900) ? 'late' : 'present';

        $upsert = $pdo->prepare(
            "INSERT INTO committee_attendance (
                id, schedule_id, student_id, status, method,
                checked_in_lat, checked_in_lng, distance_m, accuracy_m, checked_in_at
             )
             VALUES (
                gen_random_uuid(), :schedule_id, :student_id, :status, :method,
                :lat, :lng, :distance_m, :accuracy_m, CURRENT_TIMESTAMP
             )
             ON CONFLICT (schedule_id, student_id)
             DO UPDATE SET
                status = EXCLUDED.status,
                method = EXCLUDED.method,
                checked_in_lat = EXCLUDED.checked_in_lat,
                checked_in_lng = EXCLUDED.checked_in_lng,
                distance_m = EXCLUDED.distance_m,
                accuracy_m = EXCLUDED.accuracy_m,
                checked_in_at = CURRENT_TIMESTAMP
             RETURNING id, status, method, distance_m, accuracy_m, checked_in_at"
        );
        $upsert->execute([
            'schedule_id' => $scheduleId,
            'student_id' => $user['id'],
            'status' => $attStatus,
            'method' => $method,
            'lat' => $userLat,
            'lng' => $userLng,
            'distance_m' => $distanceM,
            'accuracy_m' => $accuracyM,
        ]);
        $saved = $upsert->fetch();

        // Refresh live presence heartbeat
        $touch = $pdo->prepare('UPDATE students SET last_seen_at = CURRENT_TIMESTAMP WHERE id = :id');
        $touch->execute(['id' => $user['id']]);

        $detailMsg = $method === 'pin'
            ? " via Room PIN at {$schedule['room_location']}"
            : ($distanceM !== null ? " ({$distanceM}m from {$schedule['room_location']})" : '');

        unitik_json(200, [
            'ok' => true,
            'message' => 'Checked in as ' . strtoupper($attStatus) . $detailMsg . '.',
            'attendance' => [
                'id' => (string) ($saved['id'] ?? ''),
                'student_id' => (string) $user['id'],
                'full_name' => (string) $user['full_name'],
                'roll_number' => $user['roll_number'] ?? null,
                'status' => (string) ($saved['status'] ?? $attStatus),
                'method' => (string) ($saved['method'] ?? $method),
                'distance_m' => $distanceM,
                'accuracy_m' => $accuracyM,
                'checked_in_at' => (string) ($saved['checked_in_at'] ?? gmdate('c')),
            ],
        ]);
    }

    // 2. MANUAL ATTENDANCE OVERRIDE BY DEPARTMENT HEAD / VCP / CORE / TIC
    if ($action === 'manual') {
        if (!unitik_checkin_can_manage($actor, $deptId)) {
            unitik_json(403, ['ok' => false, 'error' => 'You do not have permission to mark manual attendance for this session.']);
        }

        $targetStudentId = isset($body['student_id']) && is_string($body['student_id'])
            ? strtolower(trim($body['student_id']))
            : '';
        $attStatus = isset($body['status']) && is_string($body['status'])
            ? strtolower(trim($body['status']))
            : 'present';

        if (!unitik_is_uuid($targetStudentId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid student_id is required.']);
        }
        if (!in_array($attStatus, ['present', 'late', 'excused', 'absent'], true)) {
            unitik_json(400, ['ok' => false, 'error' => 'Invalid attendance status.']);
        }

        $mCheck = $pdo->prepare(
            "SELECT s.full_name, s.roll_number, cm.rank,
                    EXISTS(
                        SELECT 1 FROM committee_member_departments cmd
                        WHERE cmd.member_id = cm.id AND cmd.department_id = :dept_id
                    ) AS in_dept
             FROM committee_members cm
             JOIN students s ON s.id = cm.student_id
             WHERE cm.committee_id = :committee_id
               AND cm.student_id = :student_id
               AND cm.status = 'active'
             LIMIT 1"
        );
        $mCheck->execute([
            'dept_id' => $deptId,
            'committee_id' => $committeeId,
            'student_id' => $targetStudentId,
        ]);
        $targetMember = $mCheck->fetch();
        if ($targetMember === false) {
            unitik_json(404, ['ok' => false, 'error' => 'Target student is not an active member of this committee.']);
        }

        $targetRank = (string) ($targetMember['rank'] ?? '');
        if ($deptId !== null && $targetRank !== 'chairperson' && $targetRank !== 'director' && !unitik_to_bool($targetMember['in_dept'] ?? false)) {
            unitik_json(400, ['ok' => false, 'error' => 'That member is not assigned to this schedule\'s department.']);
        }

        $upsert = $pdo->prepare(
            "INSERT INTO committee_attendance (
                id, schedule_id, student_id, status, method, marked_by_id, checked_in_at
             )
             VALUES (
                gen_random_uuid(), :schedule_id, :student_id, :status, 'manual', :marked_by_id, CURRENT_TIMESTAMP
             )
             ON CONFLICT (schedule_id, student_id)
             DO UPDATE SET
                status = EXCLUDED.status,
                method = 'manual',
                marked_by_id = EXCLUDED.marked_by_id,
                checked_in_at = CURRENT_TIMESTAMP
             RETURNING id, status, method, checked_in_at"
        );
        $upsert->execute([
            'schedule_id' => $scheduleId,
            'student_id' => $targetStudentId,
            'status' => $attStatus,
            'marked_by_id' => $user['id'],
        ]);
        $saved = $upsert->fetch();

        unitik_json(200, [
            'ok' => true,
            'message' => "{$targetMember['full_name']} marked as " . strtoupper($attStatus) . '.',
            'attendance' => [
                'id' => (string) ($saved['id'] ?? ''),
                'student_id' => $targetStudentId,
                'full_name' => (string) $targetMember['full_name'],
                'roll_number' => $targetMember['roll_number'] !== null ? (string) $targetMember['roll_number'] : null,
                'status' => (string) ($saved['status'] ?? $attStatus),
                'method' => 'manual',
                'distance_m' => null,
                'accuracy_m' => null,
                'checked_in_at' => (string) ($saved['checked_in_at'] ?? gmdate('c')),
            ],
        ]);
    }

    unitik_json(400, ['ok' => false, 'error' => 'Unsupported check-in action.']);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Attendance could not be recorded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}