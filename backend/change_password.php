<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$currentPassword = isset($body['current_password']) && is_string($body['current_password'])
    ? $body['current_password']
    : '';
$newPassword = isset($body['new_password']) && is_string($body['new_password'])
    ? $body['new_password']
    : '';
$rawRoll = isset($body['roll_number']) && is_string($body['roll_number'])
    ? strtoupper(trim($body['roll_number']))
    : '';

if (strlen($newPassword) < 8 || strlen($newPassword) > 72) {
    unitik_json(400, ['ok' => false, 'error' => 'New password must be 8–72 characters.']);
}
if (preg_match('/[A-Za-z]/', $newPassword) !== 1 || preg_match('/[0-9]|[^A-Za-z0-9]/', $newPassword) !== 1) {        
    unitik_json(400, [
        'ok' => false,
        'error' => 'Use a stronger password with at least one letter and one number or symbol.',
    ]);
}

try {
    $user = unitik_require_user();
    unitik_rate_limit('change_password', 10, 600, $user['id']);
    $pdo = db();

    if ($user['role'] === 'organizer' || $user['role'] === 'admin') {
        $stmt = $pdo->prepare('SELECT password_hash FROM organizers WHERE id = :id LIMIT 1');
        $stmt->execute(['id' => $user['id']]);
        $row = $stmt->fetch();
        if ($row === false) {
            unitik_json(404, ['ok' => false, 'error' => 'Account not found.']);
        }
        if ($currentPassword === '' || !password_verify($currentPassword, (string) $row['password_hash'])) {
            unitik_json(400, ['ok' => false, 'error' => 'Current password is incorrect.']);
        }
        if (password_verify($newPassword, (string) $row['password_hash'])) {
            unitik_json(400, ['ok' => false, 'error' => 'Choose a new password different from your current one.']);
        }

        $upd = $pdo->prepare(
            'UPDATE organizers
             SET password_hash = :hash,
                 last_password_change_at = CURRENT_TIMESTAMP,
                 last_seen_at = CURRENT_TIMESTAMP
             WHERE id = :id'
        );
        $upd->execute([
            'hash' => password_hash($newPassword, PASSWORD_BCRYPT),
            'id' => $user['id'],
        ]);

        unitik_json(200, ['ok' => true, 'message' => 'Password updated successfully.']);
    }

    $stmt = $pdo->prepare(
        'SELECT password_hash, roll_number, must_change_password FROM students WHERE id = :id LIMIT 1'
    );
    $stmt->execute(['id' => $user['id']]);
    $row = $stmt->fetch();
    if ($row === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Student account not found.']);
    }

    $mustChange = unitik_to_bool($row['must_change_password'] ?? false);
    if (!$mustChange) {
        if ($currentPassword === '' || !password_verify($currentPassword, (string) $row['password_hash'])) {
            unitik_json(400, ['ok' => false, 'error' => 'Current password is incorrect.']);
        }
    }

    if (password_verify($newPassword, (string) $row['password_hash'])) {
        unitik_json(400, ['ok' => false, 'error' => 'New password must be different from your temporary password.']);
    }

    $existingRoll = $row['roll_number'] !== null ? strtoupper(trim((string) $row['roll_number'])) : '';
    $finalRoll = $rawRoll !== '' ? $rawRoll : $existingRoll;

    if ($finalRoll === '') {
        unitik_json(400, ['ok' => false, 'error' => 'Enter your campus roll number to complete onboarding.']);
    }
    if (preg_match('/^[A-Z0-9][A-Z0-9\/_-]{1,49}$/', $finalRoll) !== 1) {
        unitik_json(400, ['ok' => false, 'error' => 'Enter a valid campus roll number (2–50 letters/numbers).']);
    }

    $dupRoll = $pdo->prepare(
        'SELECT id FROM students WHERE upper(roll_number) = :roll AND id <> :id LIMIT 1'
    );
    $dupRoll->execute([
        'roll' => $finalRoll,
        'id' => $user['id'],
    ]);
    if ($dupRoll->fetch() !== false) {
        unitik_json(409, ['ok' => false, 'error' => 'That campus roll number is already linked to another student pass.']);
    }

    $upd = $pdo->prepare(
        'UPDATE students
         SET password_hash = :hash,
             roll_number = :roll_number,
             must_change_password = FALSE,
             is_verified = TRUE,
             last_password_change_at = CURRENT_TIMESTAMP,
             last_seen_at = CURRENT_TIMESTAMP
         WHERE id = :id'
    );
    $upd->execute([
        'hash' => password_hash($newPassword, PASSWORD_BCRYPT),
        'roll_number' => $finalRoll,
        'id' => $user['id'],
    ]);

    unitik_json(200, [
        'ok' => true,
        'message' => 'Strong password saved and committee pass onboarded!',
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Password could not be updated.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}