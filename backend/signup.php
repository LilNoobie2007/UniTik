<?php
declare(strict_types=1);

require_once __DIR__ . '/core/security.php';
require_once __DIR__ . '/core/db.php';
require_once __DIR__ . '/core/otp.php';

$body = unitik_bootstrap(true, false);
unitik_require_method('POST');
unitik_rate_limit('signup_ip', 8, 900);

$fullName = isset($body['full_name']) && is_string($body['full_name']) ? trim($body['full_name']) : '';
$rollNumber = isset($body['roll_number']) && is_string($body['roll_number'])
    ? strtoupper(trim($body['roll_number']))
    : '';
$collegeId = isset($body['college_id']) && is_string($body['college_id'])
    ? strtolower(trim($body['college_id']))
    : '';
$email = isset($body['email']) && is_string($body['email']) ? strtolower(trim($body['email'])) : '';
$password = isset($body['password']) && is_string($body['password']) ? $body['password'] : '';

$nameLength = function_exists('mb_strlen') ? mb_strlen($fullName) : strlen($fullName);
if ($fullName === '' || $nameLength > 100) {
    unitik_json(400, ['ok' => false, 'error' => 'Full name must be 1–100 characters.']);
}
if ($rollNumber === '' || strlen($rollNumber) < 2 || strlen($rollNumber) > 50
    || preg_match('/^[A-Z0-9][A-Z0-9\/_-]{1,49}$/', $rollNumber) !== 1) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid campus roll number is required (2–50 letters/numbers).']);
}
if (!unitik_is_uuid($collegeId)) {
    unitik_json(400, ['ok' => false, 'error' => 'Select your college from the canonical directory.']);
}
if ($email === '' || strlen($email) > 255 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid email is required.']);
}
if (strlen($password) < 8 || strlen($password) > 72) {
    unitik_json(400, ['ok' => false, 'error' => 'Password must be 8–72 characters.']);
}

if (isset($body['role']) && $body['role'] !== 'student') {
    unitik_json(403, ['ok' => false, 'error' => 'Public signup can only create a student.']);
}

try {
    $pdo = db();

    $cStmt = $pdo->prepare('SELECT id FROM colleges WHERE id = :id AND is_active = TRUE LIMIT 1');
    $cStmt->execute(['id' => $collegeId]);
    if ($cStmt->fetch() === false) {
        unitik_json(400, ['ok' => false, 'error' => 'Selected college was not found in the directory.']);
    }

    $stmt = $pdo->prepare(
        'INSERT INTO students (
            id, full_name, email, password_hash, roll_number, college_id, college_locked_at, is_verified
         )
         VALUES (
            gen_random_uuid(), :full_name, :email, :password_hash, :roll_number, :college_id, CURRENT_TIMESTAMP, FALSE
         )
         RETURNING id, full_name, email, roll_number, college_id, college_locked_at, is_verified, last_password_change_at, created_at'
    );
    $stmt->execute([
        'full_name' => $fullName,
        'email' => $email,
        'password_hash' => password_hash($password, PASSWORD_DEFAULT),
        'roll_number' => $rollNumber,
        'college_id' => $collegeId,
    ]);
    $row = $stmt->fetch();
    if ($row === false) {
        unitik_json(500, ['ok' => false, 'error' => 'Account could not be created.']);
    }

    $otpResult = unitik_issue_otp($pdo, 'student', (string) $row['id'], $email, $fullName, 'email_verify');

    $row['role'] = 'student';
    unitik_establish_session((string) $row['id'], 'student');
    unitik_json(201, [
        'ok' => true,
        'user' => unitik_user_payload($row),
        'csrf_token' => unitik_csrf_token(),
        'otp_sent' => $otpResult['ok'],
        'otp_error' => $otpResult['error'],
    ]);
} catch (PDOException $e) {
    if ((string) $e->getCode() === '23505') {
        unitik_json(409, ['ok' => false, 'error' => 'An account with that email already exists.']);
    }
    unitik_json(500, ['ok' => false, 'error' => 'Account could not be created.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}