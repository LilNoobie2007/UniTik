<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';

$body = unitik_bootstrap(true, false);
unitik_require_method('POST');

$email = isset($body['email']) && is_string($body['email']) ? strtolower(trim($body['email'])) : '';
$password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';

if ($email === '' || $password === '') {
    unitik_json(400, ['ok' => false, 'error' => 'Email and password are required.']);
}

unitik_rate_limit('login_ip', 25, 300);
unitik_rate_limit('login_email', 12, 300, $email);

const UNITIK_DUMMY_HASH = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi';
const UNITIK_MAX_LOGIN_ATTEMPTS = 5;
const UNITIK_LOCKOUT_MINUTES = 15;

/**
 * @return array<string, mixed>|null
 */
function unitik_find_login(string $table, string $email): ?array
{
    $sql = $table === 'students'
        ? 'SELECT id, full_name, email, password_hash, roll_number, is_verified,
                  last_password_change_at, created_at, account_status,
                  failed_login_attempts, locked_until
           FROM students WHERE lower(email) = :email LIMIT 1'
        : 'SELECT id, full_name, email, password_hash, last_password_change_at,
                  account_status, failed_login_attempts, locked_until
           FROM organizers WHERE lower(email) = :email LIMIT 1';
    $stmt = db()->prepare($sql);
    $stmt->execute(['email' => $email]);
    $row = $stmt->fetch();

    return $row === false ? null : $row;
}

function unitik_lockout_remaining_seconds(?array $row): int
{
    if (!is_array($row) || empty($row['locked_until'])) {
        return 0;
    }
    $ts = strtotime((string) $row['locked_until']);
    if ($ts === false) {
        return 0;
    }

    return max(0, $ts - time());
}

/**
 * Increments failed_login_attempts and sets locked_until once threshold is reached.
 *
 * @return array{attempts: int, locked: bool}
 */
function unitik_record_failed_attempt(string $table, string $id): array
{
    $stmt = db()->prepare(
        "UPDATE {$table}
         SET failed_login_attempts = COALESCE(failed_login_attempts, 0) + 1,
             locked_until = CASE
                 WHEN COALESCE(failed_login_attempts, 0) + 1 >= :max_attempts
                     THEN CURRENT_TIMESTAMP + INTERVAL '" . UNITIK_LOCKOUT_MINUTES . " minutes'
                 ELSE locked_until
             END
         WHERE id = :id
         RETURNING failed_login_attempts"
    );
    $stmt->execute([
        'max_attempts' => UNITIK_MAX_LOGIN_ATTEMPTS,
        'id' => $id,
    ]);
    $updated = $stmt->fetch();
    $attempts = is_array($updated) ? (int) ($updated['failed_login_attempts'] ?? 1) : 1;

    return [
        'attempts' => $attempts,
        'locked' => $attempts >= UNITIK_MAX_LOGIN_ATTEMPTS,
    ];
}

try {
    $student = unitik_find_login('students', $email);
    $organizer = unitik_find_login('organizers', $email);

    $lockSeconds = max(
        unitik_lockout_remaining_seconds($organizer),
        unitik_lockout_remaining_seconds($student)
    );
    if ($lockSeconds > 0) {
        $mins = (int) ceil($lockSeconds / 60);
        header('Retry-After: ' . $lockSeconds);
        unitik_json(429, [
            'ok' => false,
            'error' => 'Account temporarily locked after repeated failed sign-ins. Try again in ' . $mins . ' minute(s).',
            'retry_after' => $lockSeconds,
        ]);
    }

    $row = null;
    $kind = null;

    if (is_array($organizer) && isset($organizer['password_hash']) && is_string($organizer['password_hash'])
        && password_verify($password, $organizer['password_hash'])) {
        $row = $organizer;
        $kind = 'organizer';
    } elseif (is_array($student) && isset($student['password_hash']) && is_string($student['password_hash'])
        && password_verify($password, $student['password_hash'])) {
        $row = $student;
        $kind = 'student';
    } else {
        $pad = is_array($student) && is_string($student['password_hash'] ?? null)
            ? $student['password_hash']
            : (is_array($organizer) && is_string($organizer['password_hash'] ?? null)
                ? $organizer['password_hash']
                : UNITIK_DUMMY_HASH);
        password_verify($password, $pad);

        $lockedNow = false;
        if (is_array($organizer) && isset($organizer['id'])) {
            $res = unitik_record_failed_attempt('organizers', (string) $organizer['id']);
            if ($res['locked']) {
                $lockedNow = true;
            }
        }
        if (is_array($student) && isset($student['id'])) {
            $res = unitik_record_failed_attempt('students', (string) $student['id']);
            if ($res['locked']) {
                $lockedNow = true;
            }
        }

        if ($lockedNow) {
            unitik_json(429, [
                'ok' => false,
                'error' => 'Too many failed attempts. Account locked for ' . UNITIK_LOCKOUT_MINUTES . ' minutes.',
            ]);
        }

        unitik_json(401, ['ok' => false, 'error' => 'Invalid email or password.']);
    }

    $status = strtolower((string) ($row['account_status'] ?? ''));
    if (in_array($status, ['locked', 'suspended', 'disabled'], true)) {
        unitik_json(403, ['ok' => false, 'error' => 'This account is not active.']);
    }

    $table = $kind === 'student' ? 'students' : 'organizers';
    $hash = (string) $row['password_hash'];
    if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {
        $update = db()->prepare("UPDATE {$table} SET password_hash = :password_hash WHERE id = :id");
        $update->execute([
            'password_hash' => password_hash($password, PASSWORD_DEFAULT),
            'id' => $row['id'],
        ]);
    }

    $touch = db()->prepare(
        "UPDATE {$table}
         SET last_login_at = CURRENT_TIMESTAMP,
             failed_login_attempts = 0,
             locked_until = NULL
         WHERE id = :id"
    );
    $touch->execute(['id' => $row['id']]);

    $row['role'] = unitik_role_from_account($kind, $row['account_status'] ?? null);
    if ($kind === 'organizer') {
        $row['roll_number'] = null;
        $row['is_verified'] = true;
    }

    unitik_establish_session((string) $row['id'], $kind);
    unitik_json(200, [
        'ok' => true,
        'user' => unitik_user_payload($row),
        'csrf_token' => unitik_csrf_token(),
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Sign in could not be completed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}