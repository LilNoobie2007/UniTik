<?php
declare(strict_types=1);

require_once __DIR__ . '/mailer.php';

const UNITIK_OTP_TTL_MINUTES = 10;
const UNITIK_OTP_MAX_ATTEMPTS = 5;

function unitik_otp_hash(string $code, string $email, string $purpose): string
{
    $secret = unitik_env('UNITIK_QR_SECRET', 'unitik-local-dev-hmac-secret-change-in-prod');
    $msg = 'OTP|' . strtolower(trim($email)) . '|' . $purpose . '|' . trim($code);
    return hash_hmac('sha256', $msg, $secret);
}

/**
 * Generates, stores (hashed), and emails a 6-digit OTP code.
 *
 * @return array{ok: bool, error: ?string}
 */
function unitik_issue_otp(
    PDO $pdo,
    string $accountKind,
    string $accountId,
    string $email,
    string $fullName,
    string $purpose
): array {
    $normalizedEmail = strtolower(trim($email));
    $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $codeHash = unitik_otp_hash($code, $normalizedEmail, $purpose);

    // Invalidate any previous active OTPs for this account and purpose
    $invalidate = $pdo->prepare(
        'UPDATE auth_otps
         SET consumed_at = CURRENT_TIMESTAMP
         WHERE account_id = :account_id AND purpose = :purpose AND consumed_at IS NULL'
    );
    $invalidate->execute([
        'account_id' => $accountId,
        'purpose' => $purpose,
    ]);

    $insert = $pdo->prepare(
        "INSERT INTO auth_otps (id, account_kind, account_id, email, purpose, code_hash, attempts, expires_at)
         VALUES (
            gen_random_uuid(),
            :account_kind,
            :account_id,
            :email,
            :purpose,
            :code_hash,
            0,
            CURRENT_TIMESTAMP + INTERVAL '" . UNITIK_OTP_TTL_MINUTES . " minutes'
         )"
    );
    $insert->execute([
        'account_kind' => $accountKind,
        'account_id' => $accountId,
        'email' => $normalizedEmail,
        'purpose' => $purpose,
        'code_hash' => $codeHash,
    ]);

    $isReset = $purpose === 'password_reset';
    $subject = $isReset
        ? 'UniTik Password Reset Code: ' . $code
        : 'Verify Your UniTik Campus Email: ' . $code;
    $eyebrow = $isReset ? 'ACCOUNT RECOVERY · PASSWORD RESET' : 'CAMPUS IDENTITY · EMAIL VERIFICATION';
    $heading = $isReset ? 'Reset your password.' : 'Verify your campus pass.';
    $lead = $isReset
        ? 'Enter this 6-digit verification code on the UniTik sign-in page to set a new password.'
        : 'Enter this 6-digit verification code on your UniTik dashboard to confirm your campus email address.';

    $escName = htmlspecialchars(trim($fullName) !== '' ? $fullName : 'Student', ENT_QUOTES, 'UTF-8');
    $escCode = htmlspecialchars($code, ENT_QUOTES, 'UTF-8');
    $ttl = UNITIK_OTP_TTL_MINUTES;

    $htmlBody = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{$subject}</title>
</head>
<body style="margin:0;padding:24px;background-color:#F6F4EF;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:2px solid #111111;">
    <tr>
      <td style="background-color:#111111;color:#F6F4EF;padding:14px 24px;font-family:monospace;font-size:11px;letter-spacing:2px;text-transform:uppercase;">
        UNITIK ZERO-TRUST &nbsp;·&nbsp; <span style="color:#E63B19;font-weight:bold;">OTP</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 24px;">
        <p style="margin:0 0 8px 0;font-family:monospace;font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#555555;">
          {$eyebrow}
        </p>
        <h1 style="margin:0 0 14px 0;font-size:24px;line-height:1.2;color:#111111;">
          {$heading}
        </h1>
        <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#333333;">
          Hi {$escName},<br />{$lead}
        </p>
        <div style="border:2px dashed #111111;background-color:#F6F4EF;padding:18px;text-align:center;margin:0 0 20px 0;">
          <span style="font-family:monospace;font-size:32px;font-weight:bold;letter-spacing:10px;color:#111111;">
            {$escCode}
          </span>
        </div>
        <p style="margin:0;font-family:monospace;font-size:11px;color:#666666;">
          Expires in {$ttl} minutes. If you did not request this code, ignore this email.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
HTML;

    $textBody = "UniTik Verification Code: {$code}\n"
        . "{$lead}\n"
        . "This code expires in {$ttl} minutes.\n";

    return unitik_send_mail($normalizedEmail, $fullName, $subject, $htmlBody, $textBody);
}

/**
 * Verifies a 6-digit OTP in constant time and consumes it on success.
 *
 * @return array{ok: bool, error: ?string, account_kind?: string, account_id?: string}
 */
function unitik_verify_otp(PDO $pdo, string $email, string $purpose, string $code): array
{
    $normalizedEmail = strtolower(trim($email));
    $cleanCode = preg_replace('/\s+/', '', $code) ?? '';
    if (preg_match('/^\d{6}$/', $cleanCode) !== 1) {
        return ['ok' => false, 'error' => 'Enter the 6-digit numeric verification code.'];
    }

    $stmt = $pdo->prepare(
        'SELECT id, account_kind, account_id, code_hash, attempts, expires_at
         FROM auth_otps
         WHERE lower(email) = :email AND purpose = :purpose AND consumed_at IS NULL
         ORDER BY created_at DESC
         LIMIT 1'
    );
    $stmt->execute([
        'email' => $normalizedEmail,
        'purpose' => $purpose,
    ]);
    $row = $stmt->fetch();

    if ($row === false) {
        return ['ok' => false, 'error' => 'No active verification code found. Request a new one.'];
    }

    $expiresAt = strtotime((string) $row['expires_at']);
    if ($expiresAt === false || $expiresAt < time()) {
        $expire = $pdo->prepare('UPDATE auth_otps SET consumed_at = CURRENT_TIMESTAMP WHERE id = :id');
        $expire->execute(['id' => $row['id']]);
        return ['ok' => false, 'error' => 'This verification code has expired. Request a new one.'];
    }

    $attempts = (int) ($row['attempts'] ?? 0);
    if ($attempts >= UNITIK_OTP_MAX_ATTEMPTS) {
        $expire = $pdo->prepare('UPDATE auth_otps SET consumed_at = CURRENT_TIMESTAMP WHERE id = :id');
        $expire->execute(['id' => $row['id']]);
        return ['ok' => false, 'error' => 'Too many invalid attempts. Request a new code.'];
    }

    $expectedHash = unitik_otp_hash($cleanCode, $normalizedEmail, $purpose);
    if (!hash_equals((string) $row['code_hash'], $expectedHash)) {
        $nextAttempts = $attempts + 1;
        $bump = $pdo->prepare(
            'UPDATE auth_otps
             SET attempts = :attempts,
                 consumed_at = CASE WHEN :attempts >= :max_attempts THEN CURRENT_TIMESTAMP ELSE NULL END
             WHERE id = :id'
        );
        $bump->execute([
            'attempts' => $nextAttempts,
            'max_attempts' => UNITIK_OTP_MAX_ATTEMPTS,
            'id' => $row['id'],
        ]);

        return ['ok' => false, 'error' => 'Invalid verification code. Check the 6 digits and try again.'];
    }

    $consume = $pdo->prepare('UPDATE auth_otps SET consumed_at = CURRENT_TIMESTAMP WHERE id = :id');
    $consume->execute(['id' => $row['id']]);

    return [
        'ok' => true,
        'error' => null,
        'account_kind' => (string) $row['account_kind'],
        'account_id' => (string) $row['account_id'],
    ];
}