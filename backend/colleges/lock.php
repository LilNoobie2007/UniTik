<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method !== 'GET' && $method !== 'POST') {
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

$body = $method === 'GET' ? unitik_bootstrap(false, false) : unitik_bootstrap(true, true);

try {
    $student = unitik_require_student();
    $pdo = db();

    if ($method === 'GET') {
        $stmt = $pdo->prepare(
            'SELECT s.college_id, s.college_locked_at, c.name AS college_name, c.short_code AS college_short_code
             FROM students s
             LEFT JOIN colleges c ON c.id = s.college_id
             WHERE s.id = :id
             LIMIT 1'
        );
        $stmt->execute(['id' => $student['id']]);
        $row = $stmt->fetch();

        unitik_json(200, [
            'ok' => true,
            'college_id' => is_array($row) && $row['college_id'] !== null ? (string) $row['college_id'] : null,
            'college_name' => is_array($row) && $row['college_name'] !== null ? (string) $row['college_name'] : null,
            'college_short_code' => is_array($row) && $row['college_short_code'] !== null ? (string) $row['college_short_code'] : null,
            'college_locked_at' => is_array($row) && $row['college_locked_at'] !== null ? (string) $row['college_locked_at'] : null,
        ]);
    }

    unitik_rate_limit('college_lock', 10, 600, $student['id']);

    $collegeId = isset($body['college_id']) && is_string($body['college_id'])
        ? strtolower(trim($body['college_id']))
        : '';

    if (!unitik_is_uuid($collegeId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Select a valid college from the directory.']);
    }

    $cStmt = $pdo->prepare(
        'SELECT id, name, short_code FROM colleges WHERE id = :id AND is_active = TRUE LIMIT 1'
    );
    $cStmt->execute(['id' => $collegeId]);
    $college = $cStmt->fetch();
    if ($college === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Selected college was not found in the directory.']);
    }

    $upd = $pdo->prepare(
        'UPDATE students
         SET college_id = :college_id,
             college_locked_at = CURRENT_TIMESTAMP
         WHERE id = :id
           AND college_id IS NULL
         RETURNING college_id, college_locked_at'
    );
    $upd->execute([
        'college_id' => $collegeId,
        'id' => $student['id'],
    ]);
    $locked = $upd->fetch();

    if ($locked === false) {
        unitik_json(409, [
            'ok' => false,
            'error' => 'Your college is already locked and cannot be changed. Contact a campus admin if this needs correction.',
        ]);
    }

    unitik_json(200, [
        'ok' => true,
        'message' => 'College permanently locked to ' . (string) $college['name'] . '.',
        'college_id' => (string) $locked['college_id'],
        'college_name' => (string) $college['name'],
        'college_short_code' => $college['short_code'] !== null ? (string) $college['short_code'] : null,
        'college_locked_at' => (string) $locked['college_locked_at'],
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'College could not be locked.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}