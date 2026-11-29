<?php
declare(strict_types=1);

use Endroid\QrCode\Encoding\Encoding;
use Endroid\QrCode\ErrorCorrectionLevel\ErrorCorrectionLevelHigh;
use Endroid\QrCode\QrCode;
use Endroid\QrCode\RoundBlockSizeMode\RoundBlockSizeModeMargin;
use Endroid\QrCode\Writer\PngWriter;

require_once __DIR__ . '/../core/mailer.php';

/**
 * Generates raw PNG bytes for the signed QR payload using endroid/qr-code.
 */
function unitik_generate_qr_png(string $qrPayload): ?string
{
    try {
        $qrCode = QrCode::create($qrPayload)
            ->setEncoding(new Encoding('UTF-8'))
            ->setErrorCorrectionLevel(new ErrorCorrectionLevelHigh())
            ->setSize(240)
            ->setMargin(12)
            ->setRoundBlockSizeMode(new RoundBlockSizeModeMargin());

        $writer = new PngWriter();
        $result = $writer->write($qrCode);

        return $result->getString();
    } catch (Throwable) {
        return null;
    }
}

/**
 * Builds and dispatches a student's Editorial Ticket Stub pass email.
 *
 * @param array{full_name: string, email: string} $student
 * @param array<string, mixed> $ticketPayload
 * @return array{ok: bool, error: ?string}
 */
function unitik_send_ticket_email(array $student, array $ticketPayload): array
{
    $studentName = trim((string) ($student['full_name'] ?? 'Student'));
    $studentEmail = trim((string) ($student['email'] ?? ''));
    if ($studentEmail === '') {
        return ['ok' => false, 'error' => 'Student email address is missing.'];
    }

    $title = (string) ($ticketPayload['title'] ?? 'Campus Event');
    $venue = (string) ($ticketPayload['venue'] ?? 'To be announced');
    $tierName = (string) ($ticketPayload['tier_name'] ?? 'General Admission');
    $tierPriceRaw = (float) ($ticketPayload['tier_price'] ?? 0);
    $priceLabel = $tierPriceRaw <= 0 ? 'FREE' : '₹' . number_format($tierPriceRaw, 2);
    $ticketCode = (string) ($ticketPayload['ticket_code'] ?? '');
    $qrToken = (string) ($ticketPayload['qr_token'] ?? $ticketCode);
    $rawDate = (string) ($ticketPayload['event_date'] ?? '');

    $formattedDate = $rawDate;
    try {
        if ($rawDate !== '') {
            $dt = new DateTimeImmutable($rawDate);
            $formattedDate = $dt->format('D, d M Y · g:i A');
        }
    } catch (Exception) {
        // Keep raw date string if parsing fails
    }

    $walletUrl = rtrim(unitik_env('UNITIK_APP_URL', 'http://localhost:3000'), '/') . '/wallet';

    $qrPng = unitik_generate_qr_png($qrToken);
    $embedded = [];
    $qrHtmlBlock = '';
    if ($qrPng !== null) {
        $embedded[] = [
            'data' => $qrPng,
            'cid' => 'unitik_qr_stub',
            'filename' => 'unitik-pass-' . $ticketCode . '.png',
            'mime' => 'image/png',
        ];
        $qrHtmlBlock = '<img src="cid:unitik_qr_stub" alt="UniTik Entry QR Code" width="180" height="180" style="display:block;border:2px solid #111111;background:#ffffff;padding:8px;" />';
    } else {
        $qrHtmlBlock = '<div style="border:2px solid #111111;background:#ffffff;padding:16px;font-family:monospace;font-size:13px;font-weight:bold;color:#111111;">'
            . htmlspecialchars($qrToken, ENT_QUOTES, 'UTF-8')
            . '</div>';
    }

    $escName = htmlspecialchars($studentName, ENT_QUOTES, 'UTF-8');
    $escTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
    $escVenue = htmlspecialchars($venue, ENT_QUOTES, 'UTF-8');
    $escDate = htmlspecialchars($formattedDate, ENT_QUOTES, 'UTF-8');
    $escTier = htmlspecialchars($tierName, ENT_QUOTES, 'UTF-8');
    $escPrice = htmlspecialchars($priceLabel, ENT_QUOTES, 'UTF-8');
    $escCode = htmlspecialchars($ticketCode, ENT_QUOTES, 'UTF-8');
    $escWallet = htmlspecialchars($walletUrl, ENT_QUOTES, 'UTF-8');

    $htmlBody = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Your UniTik Pass · {$escTitle}</title>
</head>
<body style="margin:0;padding:24px;background-color:#F6F4EF;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#FFFFFF;border:2px solid #111111;">
    <tr>
      <td style="background-color:#111111;color:#F6F4EF;padding:16px 24px;font-family:monospace;font-size:12px;letter-spacing:2px;text-transform:uppercase;">
        UNITIK CAMPUS PASS &nbsp;·&nbsp; <span style="color:#E63B19;font-weight:bold;">ADMIT ONE</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 24px 20px 24px;">
        <p style="margin:0 0 8px 0;font-family:monospace;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#555555;">
          {$escTier} &nbsp;·&nbsp; {$escPrice}
        </p>
        <h1 style="margin:0 0 16px 0;font-size:26px;line-height:1.2;color:#111111;">
          {$escTitle}
        </h1>
        <p style="margin:0 0 6px 0;font-size:14px;color:#333333;">
          <strong>Holder:</strong> {$escName}
        </p>
        <p style="margin:0 0 6px 0;font-size:14px;color:#333333;">
          <strong>Venue:</strong> {$escVenue}
        </p>
        <p style="margin:0;font-size:14px;color:#333333;">
          <strong>When:</strong> {$escDate}
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding:0 24px;">
        <div style="border-top:2px dashed #CCCCCC;height:1px;line-height:1px;">&nbsp;</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td width="200" valign="top" style="padding-right:16px;">
              {$qrHtmlBlock}
            </td>
            <td valign="middle">
              <p style="margin:0 0 4px 0;font-family:monospace;font-size:10px;letter-spacing:1.8px;text-transform:uppercase;color:#666666;">
                MANUAL PASS CODE
              </p>
              <p style="margin:0 0 12px 0;font-family:monospace;font-size:18px;font-weight:bold;letter-spacing:2px;color:#111111;">
                {$escCode}
              </p>
              <p style="margin:0 0 16px 0;font-size:12px;line-height:1.5;color:#555555;">
                Signed with HMAC-SHA256. Present this QR stub or your live wallet pass at the gate.
              </p>
              <a href="{$escWallet}" style="display:inline-block;background-color:#E63B19;color:#FFFFFF;text-decoration:none;font-family:monospace;font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;padding:10px 16px;border:1.5px solid #111111;">
                OPEN LIVE WALLET &rarr;
              </a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="background-color:#F6F4EF;border-top:1px solid #E2DFD7;padding:12px 24px;font-family:monospace;font-size:10px;color:#666666;">
        UniTik Zero-Trust Ticketing · Single-entry anti-passback enforced at gate.
      </td>
    </tr>
  </table>
</body>
</html>
HTML;

    $textBody = "UNITIK CAMPUS PASS — ADMIT ONE\n"
        . "Event: {$title}\n"
        . "Tier: {$tierName} ({$priceLabel})\n"
        . "Holder: {$studentName}\n"
        . "Venue: {$venue}\n"
        . "When: {$formattedDate}\n"
        . "Manual Pass Code: {$ticketCode}\n"
        . "Signed Token: {$qrToken}\n"
        . "Live Wallet: {$walletUrl}\n";

    $subject = 'Your UniTik Pass: ' . $title . ' [' . $ticketCode . ']';

    return unitik_send_mail($studentEmail, $studentName, $subject, $htmlBody, $textBody, $embedded);
}