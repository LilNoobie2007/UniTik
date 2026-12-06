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
        $user['can_scan'] = true;
    } else {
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
        $user['can_scan'] = count($committees) > 0;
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