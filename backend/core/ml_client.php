<?php
declare(strict_types=1);

/**
 * UniTik Python ML Bridge & Fallback Risk Engine (Milestone 22)
 *
 * Calls the local Python microservice on port 8001 with strict short timeouts,
 * falling back cleanly to deterministic PHP heuristics if the engine is offline.
 */

function unitik_engine_base_url(): string
{
    $env = getenv('UNITIK_ENGINE_URL');
    $base = is_string($env) && trim($env) !== ''
        ? trim($env)
        : 'http://127.0.0.1:8001';

    return rtrim($base, '/');
}

/**
 * Compact, human-readable device label capped at 50 chars for tickets.booking_device.
 */
function unitik_detect_device_label(?string $userAgent): string
{
    $ua = trim((string) ($userAgent ?? ''));
    if ($ua === '') {
        return 'Unknown Device';
    }

    $os = 'Other OS';
    if (stripos($ua, 'Android') !== false) {
        $os = 'Android';
    } elseif (stripos($ua, 'iPhone') !== false) {
        $os = 'iPhone';
    } elseif (stripos($ua, 'iPad') !== false) {
        $os = 'iPad';
    } elseif (stripos($ua, 'Windows') !== false) {
        $os = 'Windows';
    } elseif (stripos($ua, 'Macintosh') !== false || stripos($ua, 'Mac OS') !== false) {
        $os = 'macOS';
    } elseif (stripos($ua, 'Linux') !== false) {
        $os = 'Linux';
    }

    $browser = 'Browser';
    if (stripos($ua, 'Edg/') !== false || stripos($ua, 'EdgA/') !== false) {
        $browser = 'Edge';
    } elseif (stripos($ua, 'SamsungBrowser') !== false) {
        $browser = 'Samsung Internet';
    } elseif (stripos($ua, 'VivoBrowser') !== false) {
        $browser = 'Vivo Browser';
    } elseif (stripos($ua, 'Chrome/') !== false || stripos($ua, 'CriOS/') !== false) {
        $browser = 'Chrome';
    } elseif (stripos($ua, 'Firefox/') !== false || stripos($ua, 'FxiOS/') !== false) {
        $browser = 'Firefox';
    } elseif (stripos($ua, 'Safari/') !== false) {
        $browser = 'Safari';
    }

    $label = $os . ' · ' . $browser;
    return substr($label, 0, 50);
}

/**
 * @param array<string, mixed> $payload
 * @return array<string, mixed>|null
 */
function unitik_ml_post(string $path, array $payload, float $timeoutSeconds = 1.2): ?array
{
    $url = unitik_engine_base_url() . '/' . ltrim($path, '/');
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) {
        return null;
    }

    $timeoutMs = max(250, (int) round($timeoutSeconds * 1000));
    $connectMs = max(200, min(800, $timeoutMs));

    $raw = false;
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        if ($ch === false) {
            return null;
        }
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $json,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'Accept: application/json',
            ],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => $connectMs,
            CURLOPT_TIMEOUT_MS => $timeoutMs,
            CURLOPT_NOSIGNAL => true,
        ]);
        $res = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if (is_string($res) && $status >= 200 && $status < 300) {
            $raw = $res;
        }
    } else {
        $ctx = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/json\r\nAccept: application/json\r\n",
                'content' => $json,
                'timeout' => $timeoutSeconds,
                'ignore_errors' => true,
            ],
        ]);
        $res = @file_get_contents($url, false, $ctx);
        if (is_string($res) && isset($http_response_header[0]) && preg_match('/\s2\d\d\s/', $http_response_header[0]) === 1) {
            $raw = $res;
        }
    }

    if (!is_string($raw) || trim($raw) === '') {
        return null;
    }

    $decoded = json_decode($raw, true);
    return is_array($decoded) && !empty($decoded['ok']) ? $decoded : null;
}

/**
 * @param array<string, mixed> $features
 * @return array{fraud_risk_score: float, risk_level: string, flags: list<string>, model: string}
 */
function unitik_score_booking_fallback(array $features): array
{
    $sameDevice = max(0, (int) ($features['same_device_accounts'] ?? 1));
    $b5m = max(0, (int) ($features['bookings_last_5m'] ?? 0));
    $b1h = max(0, (int) ($features['bookings_last_1h'] ?? 0));
    $ipCluster = max(0, (int) ($features['ip_account_cluster'] ?? 1));
    $ageHours = max(0.0, (float) ($features['account_age_hours'] ?? 72.0));
    $isVerified = (bool) ($features['is_verified'] ?? true);
    $qty = max(1, (int) ($features['quantity'] ?? 1));
    $maxPerUser = max(1, (int) ($features['max_per_user'] ?? 5));
    $price = max(0.0, (float) ($features['ticket_price'] ?? 0.0));

    $score = 0.0;
    $flags = [];

    if ($sameDevice >= 4) {
        $score += 0.35;
        $flags[] = 'multi_account_device_high';
    } elseif ($sameDevice >= 2) {
        $score += 0.18;
        $flags[] = 'shared_device_detected';
    }

    if ($b5m >= 4) {
        $score += 0.28;
        $flags[] = 'velocity_burst_5m';
    } elseif ($b5m >= 2) {
        $score += 0.12;
        $flags[] = 'elevated_burst_5m';
    }

    if ($b1h >= 8) {
        $score += 0.20;
        $flags[] = 'velocity_spike_1h';
    }

    if ($ipCluster >= 6) {
        $score += 0.16;
        $flags[] = 'shared_ip_cluster';
    }

    if (!$isVerified) {
        $score += 0.14;
        $flags[] = 'unverified_account';
    }

    if ($ageHours < 1.0) {
        $score += 0.15;
        $flags[] = 'brand_new_account';
    } elseif ($ageHours < 24.0) {
        $score += 0.06;
        $flags[] = 'recent_account';
    }

    if ($maxPerUser > 1 && $qty >= $maxPerUser) {
        $score += 0.10;
        $flags[] = 'max_cap_booking';
    }

    if ($price > 0 && $qty >= 3 && !$isVerified) {
        $score += 0.10;
        $flags[] = 'paid_bulk_unverified';
    }

    $clamped = round(max(0.0, min(1.0, $score)), 2);
    $level = $clamped >= 0.70 ? 'high' : ($clamped >= 0.35 ? 'medium' : 'low');

    return [
        'fraud_risk_score' => $clamped,
        'risk_level' => $level,
        'flags' => $flags,
        'model' => 'php-heuristic-fallback',
    ];
}

/**
 * @param array<string, mixed> $features
 * @return array{fraud_risk_score: float, risk_level: string, flags: list<string>, model: string}
 */
function unitik_ml_score_booking(array $features): array
{
    $remote = unitik_ml_post('/ml/fraud-score', $features, 1.0);
    if ($remote !== null && isset($remote['fraud_risk_score'])) {
        $score = round(max(0.0, min(1.0, (float) $remote['fraud_risk_score'])), 2);
        $level = isset($remote['risk_level']) && in_array($remote['risk_level'], ['low', 'medium', 'high'], true)
            ? (string) $remote['risk_level']
            : ($score >= 0.70 ? 'high' : ($score >= 0.35 ? 'medium' : 'low'));
        $flags = isset($remote['flags']) && is_array($remote['flags'])
            ? array_values(array_map('strval', $remote['flags']))
            : [];

        return [
            'fraud_risk_score' => $score,
            'risk_level' => $level,
            'flags' => $flags,
            'model' => isset($remote['model']) ? (string) $remote['model'] : 'python-ml',
        ];
    }

    return unitik_score_booking_fallback($features);
}

/**
 * @param array<string, mixed> $payload
 * @return array<string, mixed>
 */
function unitik_ml_predict_turnout(array $payload): array
{
    $remote = unitik_ml_post('/ml/turnout-predict', $payload, 1.0);
    if ($remote !== null) {
        return $remote;
    }

    $capacity = max(0, (int) ($payload['capacity'] ?? 0));
    $sold = max(0, (int) ($payload['sold'] ?? 0));
    $waitlist = max(0, (int) ($payload['waitlist_waiting'] ?? 0));
    $daysLeft = max(0.0, (float) ($payload['days_until_event'] ?? 0.0));
    $avgPrice = max(0.0, (float) ($payload['avg_price'] ?? 0.0));

    $timeline = isset($payload['booking_timeline']) && is_array($payload['booking_timeline'])
        ? array_slice($payload['booking_timeline'], -7)
        : [];
    $sum = 0;
    foreach ($timeline as $pt) {
        if (is_array($pt)) {
            $sum += max(0, (int) ($pt['bookings'] ?? 0));
        }
    }
    $velocity = count($timeline) > 0 ? round($sum / count($timeline), 2) : 0.0;
    $remaining = max(0, $capacity - $sold);
    $future = ($velocity * min($daysLeft, 60.0)) + ($waitlist * 0.60);
    $projectedBookings = $capacity > 0 ? min($capacity, (int) round($sold + $future)) : $sold;
    $showRate = $avgPrice > 0 ? 0.86 : 0.72;
    $projectedTurnout = (int) round($projectedBookings * $showRate);

    return [
        'ok' => true,
        'daily_velocity' => $velocity,
        'projected_bookings' => $projectedBookings,
        'uncapped_demand' => (int) round($sold + $future),
        'expected_show_rate_pct' => round($showRate * 100, 1),
        'projected_turnout' => $projectedTurnout,
        'estimated_sellout_days' => ($remaining > 0 && $velocity > 0.05) ? round($remaining / $velocity, 1) : ($remaining === 0 && $capacity > 0 ? 0.0 : null),
        'recommended_scanners' => max(1, (int) ceil(max(1, $projectedTurnout) / 120)),
        'recommended_help_desks' => max(1, (int) ceil(max(1, $projectedTurnout) / 350)),
        'confidence' => count($timeline) >= 5 ? 'high' : (count($timeline) >= 2 ? 'medium' : 'low'),
        'model' => 'php-fallback-velocity',
    ];
}

/**
 * @param array<string, mixed> $payload
 * @return array<string, mixed>
 */
function unitik_ml_surge_pricing(array $payload): array
{
    $remote = unitik_ml_post('/ml/surge-pricing', $payload, 1.0);
    if ($remote !== null) {
        return $remote;
    }

    $basePrice = max(0.0, (float) ($payload['base_price'] ?? 0.0));
    $capacity = max(0, (int) ($payload['capacity'] ?? 0));
    $sold = max(0, (int) ($payload['sold'] ?? 0));
    $waitlist = max(0, (int) ($payload['waitlist_waiting'] ?? 0));

    if ($basePrice <= 0.0) {
        return [
            'ok' => true,
            'base_price' => 0.0,
            'suggested_price' => 0.0,
            'multiplier' => 1.0,
            'delta_pct' => 0.0,
            'demand_tier' => 'free',
            'reason' => 'Free campus tier — keep at ₹0 or add a paid tier to enable surge guidance.',
            'model' => 'php-fallback-surge',
        ];
    }

    $fill = $capacity > 0 ? ($sold / $capacity) : 0.0;
    $mult = 1.0;
    if ($waitlist > 0) {
        $mult += min(0.20, 0.06 + ($waitlist / 80.0));
    }
    if ($fill >= 0.85) {
        $mult += 0.18;
    } elseif ($fill >= 0.65) {
        $mult += 0.08;
    }
    $mult = max(0.90, min(1.50, $mult));
    $suggested = max(10.0, round(($basePrice * $mult) / 10.0) * 10.0);

    return [
        'ok' => true,
        'base_price' => round($basePrice, 2),
        'suggested_price' => round($suggested, 2),
        'multiplier' => round($mult, 2),
        'delta_pct' => round((($suggested - $basePrice) / $basePrice) * 100.0, 1),
        'demand_tier' => $mult >= 1.25 ? 'surge' : ($mult >= 1.08 ? 'high' : 'steady'),
        'reason' => 'Fallback estimate based on seat fill rate and active waitlist.',
        'model' => 'php-fallback-surge',
    ];
}