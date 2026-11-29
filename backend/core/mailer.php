<?php
declare(strict_types=1);

use PHPMailer\PHPMailer\Exception as MailerException;
use PHPMailer\PHPMailer\PHPMailer;

require_once dirname(__DIR__, 2) . '/vendor/autoload.php';

/**
 * Reads an environment variable from $_ENV, getenv(), or the root .env file.
 */
function unitik_env(string $key, string $default = ''): string
{
    static $dotenv = null;

    $direct = $_ENV[$key] ?? getenv($key);
    if (is_string($direct) && trim($direct) !== '') {
        return trim($direct);
    }

    if ($dotenv === null) {
        $dotenv = [];
        $envPath = dirname(__DIR__, 2) . '/.env';
        if (is_file($envPath) && is_readable($envPath)) {
            $lines = file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
            if (is_array($lines)) {
                foreach ($lines as $line) {
                    $trimmed = trim($line);
                    if ($trimmed === '' || str_starts_with($trimmed, '#') || !str_contains($trimmed, '=')) {
                        continue;
                    }
                    [$k, $v] = explode('=', $trimmed, 2);
                    $k = trim($k);
                    $v = trim(trim($v), "\"'");
                    if ($k !== '') {
                        $dotenv[$k] = $v;
                    }
                }
            }
        }
    }

    return isset($dotenv[$key]) && $dotenv[$key] !== '' ? $dotenv[$key] : $default;
}

function unitik_smtp_configured(): bool
{
    $host = unitik_env('SMTP_HOST');
    $user = unitik_env('SMTP_USER');
    $pass = unitik_env('SMTP_PASS');

    return $host !== ''
        && $user !== ''
        && $pass !== ''
        && $user !== 'your-email@gmail.com'
        && $pass !== 'your-16-char-app-password';
}

/**
 * Sends a transactional HTML + plain-text email via PHPMailer SMTP.
 *
 * @param list<array{data: string, cid: string, filename: string, mime: string}> $embeddedImages
 * @return array{ok: bool, error: ?string}
 */
function unitik_send_mail(
    string $toEmail,
    string $toName,
    string $subject,
    string $htmlBody,
    string $textBody,
    array $embeddedImages = []
): array {
    if (!unitik_smtp_configured()) {
        return ['ok' => false, 'error' => 'SMTP credentials are not configured in .env.'];
    }

    $host = unitik_env('SMTP_HOST', 'smtp.gmail.com');
    $port = (int) unitik_env('SMTP_PORT', '587');
    $secure = strtolower(unitik_env('SMTP_SECURE', 'tls'));
    $username = unitik_env('SMTP_USER');
    $password = unitik_env('SMTP_PASS');
    $fromEmail = unitik_env('SMTP_FROM_EMAIL', $username);
    $fromName = unitik_env('SMTP_FROM_NAME', 'UniTik Campus Pass');

    $mail = new PHPMailer(true);

    try {
        $mail->isSMTP();
        $mail->Host = $host;
        $mail->SMTPAuth = true;
        $mail->Username = $username;
        $mail->Password = $password;
        $mail->Port = $port > 0 ? $port : 587;
        $mail->Timeout = 10;
        $mail->CharSet = 'UTF-8';

        if ($secure === 'ssl' || $port === 465) {
            $mail->SMTPSecure = PHPMailer::ENCRYPTION_SMTPS;
        } else {
            $mail->SMTPSecure = PHPMailer::ENCRYPTION_STARTTLS;
        }

        $mail->setFrom($fromEmail, $fromName);
        $mail->addAddress($toEmail, $toName);

        foreach ($embeddedImages as $img) {
            $mail->addStringEmbeddedImage(
                $img['data'],
                $img['cid'],
                $img['filename'],
                'base64',
                $img['mime']
            );
        }

        $mail->isHTML(true);
        $mail->Subject = $subject;
        $mail->Body = $htmlBody;
        $mail->AltBody = $textBody;

        $mail->send();
        return ['ok' => true, 'error' => null];
    } catch (MailerException $e) {
        return ['ok' => false, 'error' => 'Mail delivery failed: ' . $e->getMessage()];
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => 'Mail delivery error: ' . $e->getMessage()];
    }
}