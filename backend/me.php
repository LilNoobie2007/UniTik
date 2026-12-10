<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';

unitik_bootstrap(false, false);
unitik_require_method('GET');

function unitik_me_rank_label(string $rank, ?string $positionTitle): string
{
    if ($positionTitle !== null && trim($positionTitle) !== '') {
        return trim($positionTitle);
    }

    return match ($rank) {
        'organizer' => 'Teacher-in-Charge',
        'chairperson' => 'Chairperson',
        'director' => 'Director',
        'vcp' => 'VCP',
        'head' => 'Department Head',
        'member' => 'Committee Member',
        default => ucfirst($rank),
    };
}

try {
    $user = unitik_require_user();
    $pdo = db();

    $committees = [];
    if ($user['role'] === 'organizer' || $user['role'] === 'admin') {
        $touch = $pdo->prepare(
            'UPDATE organizers SET last_seen_at = CURRENT_TIMESTAMP WHERE id = :id RETURNING last_seen_at'
        );
        $touch->execute(['id' => $user['id']]);
        $tRow = $touch->fetch();

        $stmt = $pdo->prepare(
            "SELECT id, name, academic_year
             FROM committees
             WHERE organizer_id = :organizer_id AND status = 'active'
             ORDER BY created_at DESC"
        );
        $stmt->execute(['organizer_id' => $user['id']]);
        foreach ($stmt->fetchAll() as $row) {
            if (!is_array($row)) {
                continue;
            }
            $committees[] = [
                'id' => (string) $row['id'],
                'name' => (string) $row['name'],
                'academic_year' => (string) $row['academic_year'],
                'rank' => 'organizer',
                'display_role' => 'Teacher-in-Charge',
            ];
        }
        $user['must_change_password'] = false;
        $user['last_seen_at'] = is_array($tRow) && isset($tRow['last_seen_at']) ? (string) $tRow['last_seen_at'] : gmdate('c');
        $user['is_online'] = true;
        $user['can_scan'] = true;
    } else {
        $touch = $pdo->prepare(
            'UPDATE students
             SET last_seen_at = CURRENT_TIMESTAMP
             WHERE id = :id
             RETURNING must_change_password, last_seen_at, roll_number, is_verified'
        );
        $touch->execute(['id' => $user['id']]);
        $sRow = $touch->fetch();

        $mustChange = is_array($sRow) ? unitik_to_bool($sRow['must_change_password'] ?? false) : false;
        if (is_array($sRow)) {
            $user['roll_number'] = $sRow['roll_number'] !== null ? (string) $sRow['roll_number'] : null;
            $user['is_verified'] = unitik_to_bool($sRow['is_verified'] ?? false);
        }

        $stmt = $pdo->prepare(
            "SELECT c.id, c.name, c.academic_year, cm.rank, cm.position_title
             FROM committee_members cm
             JOIN committees c ON c.id = cm.committee_id
             WHERE cm.student_id = :student_id
               AND cm.status = 'active'
               AND c.status = 'active'
             ORDER BY cm.joined_at DESC"
        );
        $stmt->execute(['student_id' => $user['id']]);
        foreach ($stmt->fetchAll() as $row) {
            if (!is_array($row)) {
                continue;
            }
            $rank = (string) $row['rank'];
            $title = $row['position_title'] !== null ? (string) $row['position_title'] : null;
            $committees[] = [
                'id' => (string) $row['id'],
                'name' => (string) $row['name'],
                'academic_year' => (string) $row['academic_year'],
                'rank' => $rank,
                'display_role' => unitik_me_rank_label($rank, $title),
            ];
        }

        $user['must_change_password'] = $mustChange;
        $user['last_seen_at'] = is_array($sRow) && isset($sRow['last_seen_at']) ? (string) $sRow['last_seen_at'] : gmdate('c');
        $user['is_online'] = true;
        $user['can_scan'] = count($committees) > 0 && !$mustChange;
    }

    $user['committees'] = $committees;

    unitik_json(200, [
        'ok' => true,
        'user' => $user,
        'csrf_token' => unitik_csrf_token(),
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Profile could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}