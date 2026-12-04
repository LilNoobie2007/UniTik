<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';
require_once __DIR__ . '/core/otp.php';

$body = unitik_bootstrap(true, false);
unitik_require_method('POST');

$email = isset($body['email']) && is_string($body['email']) ? strtolower(trim($body['email'])) : '';
$otp = isset($body['otp']) && is_string($body['otp']) ? trim($body['otp']) : '';
$newPassword = isset($body['new_password']) && is_string($body['new_password']) ? $body['new_password'] : '';

if ($email === '' || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid email is required.']);
}
if (strlen($newPassword) < 8 || strlen($newPassword) > 72) {
    unitik_json(400, ['ok' => false, 'error' => 'New password must be 8–72 characters.']);
}

unitik_rate_limit('reset_pw_ip', 15, 900);
unitik_rate_limit('reset_pw_email', 8, 900, $email);

try {
    $pdo = db();
    $verified = unitik_verify_otp($pdo, $email, 'password_reset', $otp);
    if (!$verified['ok']) {
        unitik_json(400, ['ok' => false, 'error' => $verified['error'] ?? 'Invalid or expired reset code.']);
    }

    $table = ($verified['account_kind'] ?? '') === 'organizer' ? 'organizers' : 'students';
    $accountId = (string) ($verified['account_id'] ?? '');
    if (!unitik_is_uuid($accountId)) {
        unitik_json(400, ['ok' => false, 'error' => 'Account could not be resolved.']);
    }

    $update = $pdo->prepare(
        "UPDATE {$table}
         SET password_hash = :password_hash,
             last_password_change_at = CURRENT_TIMESTAMP,
             failed_login_attempts = 0,
             locked_until = NULL
         WHERE id = :id"
    );
    $update->execute([
        'password_hash' => password_hash($newPassword, PASSWORD_DEFAULT),
        'id' => $accountId,
    ]);

    unitik_json(200, [
        'ok' => true,
        'message' => 'Password updated. Sign in with your new password.',
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Password could not be updated.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}