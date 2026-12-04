<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';
require_once __DIR__ . '/core/otp.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$action = isset($body['action']) && is_string($body['action']) ? strtolower(trim($body['action'])) : 'verify';
if ($action !== 'send' && $action !== 'verify') {
    unitik_json(400, ['ok' => false, 'error' => 'Action must be "send" or "verify".']);
}

$rawRoll = isset($body['roll_number']) && is_string($body['roll_number'])
    ? strtoupper(trim($body['roll_number']))
    : '';
if ($rawRoll !== '' && (strlen($rawRoll) < 2 || strlen($rawRoll) > 50 || preg_match('/^[A-Z0-9][A-Z0-9\/_-]{1,49}$/', $rawRoll) !== 1)) {
    unitik_json(400, ['ok' => false, 'error' => 'Roll number must be 2–50 letters/numbers (e.g. 26TBSCIT034).']);
}

try {
    $student = unitik_require_student();
    $pdo = db();

    if ($student['is_verified']) {
        unitik_json(200, [
            'ok' => true,
            'message' => 'Your campus email is already verified.',
            'user' => $student,
        ]);
    }

    if ($action === 'send') {
        unitik_rate_limit('otp_send_student', 5, 600, $student['id']);

        if ($rawRoll !== '' && $rawRoll !== ($student['roll_number'] ?? '')) {
            $saveRoll = $pdo->prepare('UPDATE students SET roll_number = :roll WHERE id = :id');
            $saveRoll->execute(['roll' => $rawRoll, 'id' => $student['id']]);
        }

        $sent = unitik_issue_otp(
            $pdo,
            'student',
            $student['id'],
            $student['email'],
            $student['full_name'],
            'email_verify'
        );

        if (!$sent['ok']) {
            unitik_json(502, [
                'ok' => false,
                'error' => $sent['error'] ?? 'Verification code could not be emailed.',
            ]);
        }

        unitik_json(200, [
            'ok' => true,
            'message' => 'A 6-digit verification code has been emailed to ' . $student['email'] . '.',
        ]);
    }

    unitik_rate_limit('otp_verify_student', 10, 600, $student['id']);

    $effectiveRoll = $rawRoll !== '' ? $rawRoll : (string) ($student['roll_number'] ?? '');
    if ($effectiveRoll === '') {
        unitik_json(400, ['ok' => false, 'error' => 'Enter your campus roll number before verifying.']);
    }

    $otpCode = isset($body['otp']) && is_string($body['otp']) ? trim($body['otp']) : '';
    $check = unitik_verify_otp($pdo, $student['email'], 'email_verify', $otpCode);
    if (!$check['ok']) {
        unitik_json(400, ['ok' => false, 'error' => $check['error'] ?? 'Invalid verification code.']);
    }

    $update = $pdo->prepare(
        'UPDATE students
         SET is_verified = TRUE, roll_number = :roll_number
         WHERE id = :id
         RETURNING id, full_name, email, roll_number, is_verified, last_password_change_at, created_at'
    );
    $update->execute([
        'roll_number' => $effectiveRoll,
        'id' => $student['id'],
    ]);
    $updatedRow = $update->fetch();
    if ($updatedRow === false) {
        unitik_json(500, ['ok' => false, 'error' => 'Account could not be verified.']);
    }

    $updatedRow['role'] = 'student';
    unitik_json(200, [
        'ok' => true,
        'message' => 'Campus email and roll number verified.',
        'user' => unitik_user_payload($updatedRow),
    ]);
} catch (PDOException) {
    unitik_json(500, ['ok' => false, 'error' => 'Email verification could not be completed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}