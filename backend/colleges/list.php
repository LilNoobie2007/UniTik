<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';

unitik_bootstrap(false, false);
unitik_require_method('GET');

try {
    $stmt = db()->query(
        'SELECT id, name, short_code, city
         FROM colleges
         WHERE is_active = TRUE
         ORDER BY name ASC'
    );

    if ($stmt === false) {
        unitik_json(500, ['ok' => false, 'error' => 'Colleges could not be loaded.']);
    }

    $colleges = [];
    foreach ($stmt as $row) {
        if (!is_array($row)) {
            continue;
        }
        $colleges[] = [
            'id' => (string) $row['id'],
            'name' => (string) $row['name'],
            'short_code' => $row['short_code'] !== null ? (string) $row['short_code'] : null,
            'city' => (string) ($row['city'] ?? 'Mumbai'),
        ];
    }

    unitik_json(200, ['ok' => true, 'colleges' => $colleges]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Colleges could not be loaded.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}