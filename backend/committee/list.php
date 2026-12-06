<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

unitik_bootstrap(false, false);
unitik_require_method('GET');

try {
    $user = unitik_require_user();
    $pdo = db();

    $committeeIds = [];
    if ($user['role'] === 'admin') {
        $stmt = $pdo->query("SELECT id FROM committees WHERE status = 'active' ORDER BY created_at DESC");
        if ($stmt !== false) {
            foreach ($stmt->fetchAll() as $row) {
                if (is_array($row) && isset($row['id'])) {
                    $committeeIds[] = (string) $row['id'];
                }
            }
        }
    } elseif ($user['role'] === 'organizer') {
        $stmt = $pdo->prepare(
            "SELECT id FROM committees WHERE organizer_id = :organizer_id AND status = 'active' ORDER BY created_at DESC"
        );
        $stmt->execute(['organizer_id' => $user['id']]);
        foreach ($stmt->fetchAll() as $row) {
            if (is_array($row) && isset($row['id'])) {
                $committeeIds[] = (string) $row['id'];
            }
        }
    } else {
        $stmt = $pdo->prepare(
            "SELECT DISTINCT cm.committee_id AS id
             FROM committee_members cm
             JOIN committees c ON c.id = cm.committee_id
             WHERE cm.student_id = :student_id
               AND cm.status = 'active'
               AND c.status = 'active'
             ORDER BY cm.committee_id ASC"
        );
        $stmt->execute(['student_id' => $user['id']]);
        foreach ($stmt->fetchAll() as $row) {
            if (is_array($row) && isset($row['id'])) {
                $committeeIds[] = (string) $row['id'];
            }
        }
    }

    $committees = [];
    foreach ($committeeIds as $cid) {
        $hydrated = unitik_hydrate_committee($pdo, $cid, $user);
        if ($hydrated !== null) {
            $committees[] = $hydrated;
        }
    }

    unitik_json(200, [
        'ok' => true,
        'committees' => $committees,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Committees could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}