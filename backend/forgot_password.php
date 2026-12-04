<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';
require_once __DIR__ . '/core/otp.php';

$body = unitik_bootstrap(true, false);
unitik_require_method('POST');

$email = isset($body['email']) && is_string($body['email']) ? strtolower(trim($body['email'])) : '';
if ($email === '' || strlen($email) > 255 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
    unitik_json(400, ['ok' => false, 'error' => 'Enter a valid campus email address.']);
}

unitik_rate_limit('forgot_pw_ip', 10, 900);
unitik_rate_limit('forgot_pw_email', 4, 900, $email);

if (!unitik_smtp_configured()) {
    unitik_json(503, ['ok' => false, 'error' => 'Email delivery is not configured on this server.']);
}

const UNITIK_FORGOT_NEUTRAL_MSG = 'If an active account matches that email, a 6-digit password reset code has been sent.';

try {
    $pdo = db();
    $accountKind = null;
    $account = null;

    $orgStmt = $pdo->prepare(
        'SELECT id, full_name, email, account_status FROM organizers WHERE lower(email) = :email LIMIT 1'
    );
    $orgStmt->execute(['email' => $email]);
    $orgRow = $orgStmt->fetch();
    if (is_array($orgRow)) {
        $accountKind = 'organizer';
        $account = $orgRow;
    } else {
        $stuStmt = $pdo->prepare(
            'SELECT id, full_name, email, account_status FROM students WHERE lower(email) = :email LIMIT 1'
        );
        $stuStmt->execute(['email' => $email]);
        $stuRow = $stuStmt->fetch();
        if (is_array($stuRow)) {
            $accountKind = 'student';
            $account = $stuRow;
        }
    }

    if (is_array($account) && $accountKind !== null) {
        $status = strtolower((string) ($account['account_status'] ?? ''));
        if (!in_array($status, ['suspended', 'disabled'], true)) {
            unitik_issue_otp(
                $pdo,
                $accountKind,
                (string) $account['id'],
                (string) $account['email'],
                (string) $account['full_name'],
                'password_reset'
            );
        }
    }

    unitik_json(200, [
        'ok' => true,
        'message' => UNITIK_FORGOT_NEUTRAL_MSG,
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Password reset request could not be processed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}