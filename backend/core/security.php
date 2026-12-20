<?php
declare(strict_types=1);

/**
 * UniTik Security & Access Control Module
 *
 * Core Zero-Trust RBAC, CORS whitelist, HttpOnly session management,
 * synchronizer CSRF protection, and sliding-window rate limiting.
 */

const UNITIK_ALLOWED_ORIGINS = [
    'http://localhost:3000',
];

function unitik_apply_cors(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if (!is_string($origin) || !in_array($origin, UNITIK_ALLOWED_ORIGINS, true)) {
        return;
    }

    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Credentials: true');
    header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Accept, Authorization, X-Requested-With, X-CSRF-Token, X-Device-Fingerprint');
    header('Access-Control-Expose-Headers: X-CSRF-Token, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining');
    header('Access-Control-Max-Age: 86400');
}

function unitik_handle_preflight(): void
{
    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method !== 'OPTIONS') {
        return;
    }

    unitik_apply_cors();
    http_response_code(200);
    header('Content-Length: 0');
    header('Cache-Control: no-store');
    exit;
}

function unitik_start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }

    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');

    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.cookie_httponly', '1');
    ini_set('session.cookie_secure', $https ? '1' : '0');
    ini_set('session.cookie_samesite', 'Lax');

    session_name('UNITIK_SESSION');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'domain' => '',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);

    session_start();
}

/**
 * Returns or lazily creates the per-session CSRF synchronizer token.
 */
function unitik_csrf_token(): string
{
    unitik_start_session();
    $token = $_SESSION['csrf_token'] ?? '';
    if (!is_string($token) || strlen($token) < 32) {
        $token = bin2hex(random_bytes(32));
        $_SESSION['csrf_token'] = $token;
    }

    return $token;
}

/**
 * Enforces X-CSRF-Token on all state-changing requests for authenticated sessions.
 */
function unitik_enforce_csrf(): void
{
    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
        return;
    }

    unitik_start_session();
    if (empty($_SESSION['user_id'])) {
        return;
    }

    $expected = unitik_csrf_token();
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($provided) || trim($provided) === '' || !hash_equals($expected, trim($provided))) {
        unitik_json(403, [
            'ok' => false,
            'code' => 'CSRF_INVALID',
            'error' => 'Invalid or missing CSRF token. Refresh the page and try again.',
        ]);
    }
}

/**
 * Resolves the caller's IP address for rate-limit bucketing.
 */
function unitik_client_ip(): string
{
    $remote = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';
    return is_string($remote) && $remote !== '' ? trim($remote) : '127.0.0.1';
}

/**
 * Sliding-window rate limiter backed by file locks in the system temp directory.
 */
function unitik_rate_limit(string $bucket, int $maxRequests, int $windowSeconds, ?string $identifier = null): void
{
    $key = $identifier !== null && trim($identifier) !== ''
        ? strtolower(trim($identifier))
        : unitik_client_ip();

    $dir = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'unitik_rl';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return;
    }

    $path = $dir . DIRECTORY_SEPARATOR . hash('sha256', $bucket . '|' . $key) . '.json';
    $fp = @fopen($path, 'c+');
    if ($fp === false) {
        return;
    }

    $now = time();
    $cutoff = $now - $windowSeconds;
    $blocked = false;
    $retryAfter = 1;
    $remaining = $maxRequests;

    try {
        if (!flock($fp, LOCK_EX)) {
            return;
        }

        $raw = stream_get_contents($fp);
        $hits = [];
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                foreach ($decoded as $ts) {
                    if (is_int($ts) && $ts > $cutoff) {
                        $hits[] = $ts;
                    }
                }
            }
        }

        if (count($hits) >= $maxRequests) {
            $blocked = true;
            $oldest = $hits[0] ?? $now;
            $retryAfter = max(1, ($oldest + $windowSeconds) - $now);
            $remaining = 0;
        } else {
            $hits[] = $now;
            $remaining = max(0, $maxRequests - count($hits));
            ftruncate($fp, 0);
            rewind($fp);
            fwrite($fp, (string) json_encode($hits));
            fflush($fp);
        }

        flock($fp, LOCK_UN);
    } finally {
        fclose($fp);
    }

    if (!headers_sent()) {
        header('X-RateLimit-Limit: ' . $maxRequests);
        header('X-RateLimit-Remaining: ' . $remaining);
    }

    if ($blocked) {
        if (!headers_sent()) {
            header('Retry-After: ' . $retryAfter);
        }
        unitik_json(429, [
            'ok' => false,
            'error' => 'Too many requests. Please wait ' . $retryAfter . ' second(s) and try again.',
            'retry_after' => $retryAfter,
        ]);
    }
}

function unitik_to_bool(mixed $value): bool
{
    return $value === true || $value === 1 || $value === '1' || $value === 't' || $value === 'true';
}

function unitik_current_user_id(): ?string
{
    unitik_start_session();
    $id = $_SESSION['user_id'] ?? null;

    if (!is_string($id) || !preg_match(
        '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i',
        $id
    )) {
        return null;
    }

    return strtolower($id);
}

function unitik_establish_session(string $userId, string $kind): void
{
    if (!unitik_is_uuid($userId) || ($kind !== 'student' && $kind !== 'organizer')) {
        throw new InvalidArgumentException('Invalid account.');
    }

    unitik_start_session();
    session_regenerate_id(true);
    $_SESSION = [
        'user_id' => strtolower($userId),
        'account_kind' => $kind,
        'csrf_token' => bin2hex(random_bytes(32)),
    ];
}

function unitik_account_kind(): ?string
{
    unitik_start_session();
    $kind = $_SESSION['account_kind'] ?? null;
    if ($kind === 'student' || $kind === 'organizer') {
        return $kind;
    }

    return null;
}

function unitik_role_from_account(string $kind, mixed $accountStatus): string
{
    if ($kind === 'student') {
        return 'student';
    }
    if (is_string($accountStatus) && strtolower($accountStatus) === 'admin') {
        return 'admin';
    }

    return 'organizer';
}

/**
 * @return array{
 *   id: string,
 *   full_name: string,
 *   email: string,
 *   role: string,
 *   roll_number: ?string,
 *   is_verified: bool,
 *   last_password_change_at: ?string,
 *   created_at: string
 * }|null
 */
function unitik_session_user(): ?array
{
    $id = unitik_current_user_id();
    $kind = unitik_account_kind();

    if ($id === null || $kind === null) {
        return null;
    }
    if (!function_exists('db')) {
        throw new RuntimeException('Database is not loaded.');
    }

    if ($kind === 'student') {
        $stmt = db()->prepare(
            'SELECT id, full_name, email, roll_number, is_verified, last_password_change_at, created_at, account_status
             FROM students
             WHERE id = :id
             LIMIT 1'
        );
    } else {
        $stmt = db()->prepare(
            'SELECT id, full_name, email, last_password_change_at, account_status
             FROM organizers
             WHERE id = :id
             LIMIT 1'
        );
    }

    $stmt->execute(['id' => $id]);
    $row = $stmt->fetch();

    if ($row === false) {
        return null;
    }

    $row['role'] = unitik_role_from_account($kind, $row['account_status'] ?? null);
    if ($kind === 'organizer') {
        $row['roll_number'] = null;
        $row['is_verified'] = true;
    }

    return unitik_user_payload($row);
}

function unitik_destroy_session(): void
{
    unitik_start_session();
    $_SESSION = [];

    $params = session_get_cookie_params();
    setcookie(session_name(), '', [
        'expires' => time() - 42000,
        'path' => $params['path'] !== '' ? $params['path'] : '/',
        'domain' => $params['domain'],
        'secure' => (bool) $params['secure'],
        'httponly' => true,
        'samesite' => 'Lax',
    ]);

    session_destroy();
}

/**
 * @param array<string, mixed> $row
 * @return array{
 *   id: string,
 *   full_name: string,
 *   email: string,
 *   role: string,
 *   roll_number: ?string,
 *   is_verified: bool,
 *   last_password_change_at: ?string,
 *   created_at: string
 * }
 */
function unitik_user_payload(array $row): array
{
    $role = (string) $row['role'];
    $isVerified = array_key_exists('is_verified', $row)
        ? unitik_to_bool($row['is_verified'])
        : ($role !== 'student');

    return [
        'id' => (string) $row['id'],
        'full_name' => (string) $row['full_name'],
        'email' => (string) $row['email'],
        'role' => $role,
        'roll_number' => isset($row['roll_number']) && is_string($row['roll_number']) && trim($row['roll_number']) !== ''
            ? trim($row['roll_number'])
            : null,
        'is_verified' => $isVerified,
        'last_password_change_at' => isset($row['last_password_change_at']) && $row['last_password_change_at'] !== null
            ? (string) $row['last_password_change_at']
            : null,
        'created_at' => isset($row['created_at']) && $row['created_at'] !== null ? (string) $row['created_at'] : '',
    ];
}

function unitik_require_user(): array
{
    $user = unitik_session_user();
    if ($user === null) {
        unitik_json(401, ['ok' => false, 'error' => 'Not signed in.']);
    }

    return $user;
}

function unitik_require_role(string $role): array
{
    $user = unitik_require_user();
    if ($user['role'] !== $role) {
        unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this.']);
    }

    return $user;
}

function unitik_is_planner(array $user): bool
{
    return $user['role'] === 'organizer' || $user['role'] === 'admin';
}

function unitik_require_planner(): array
{
    $user = unitik_require_user();
    if (!unitik_is_planner($user)) {
        unitik_json(403, ['ok' => false, 'error' => 'Only an event planner can do that.']);
    }

    return $user;
}

function unitik_require_student(): array
{
    $user = unitik_require_user();
    if ($user['role'] !== 'student') {
        unitik_json(403, ['ok' => false, 'error' => 'Only a student can do that.']);
    }

    return $user;
}

function unitik_can_manage_event(array $user, string $organizerId): bool
{
    if ($user['role'] === 'admin') {
        return true;
    }

    return $user['role'] === 'organizer' && strtolower($user['id']) === strtolower($organizerId);
}

function unitik_is_uuid(string $value): bool
{
    return preg_match(
        '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i',
        $value
    ) === 1;
}

function unitik_require_method(string $method): void
{
    $expected = strtoupper($method);
    $actual = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($actual === $expected) {
        return;
    }

    header('Allow: ' . $expected);
    unitik_json(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

/**
 * @return array<string, mixed>
 */
function unitik_read_json(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }

    try {
        $decoded = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        unitik_json(400, ['ok' => false, 'error' => 'Invalid JSON payload.']);
    }

    if (!is_array($decoded)) {
        unitik_json(400, ['ok' => false, 'error' => 'JSON payload must be an object.']);
    }

    return $decoded;
}

/**
 * @param array<string, mixed> $payload
 */
function unitik_json(int $status, array $payload): never
{
    if (!headers_sent()) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        if (session_status() === PHP_SESSION_ACTIVE && !empty($_SESSION['csrf_token']) && is_string($_SESSION['csrf_token'])) {
            header('X-CSRF-Token: ' . $_SESSION['csrf_token']);
        }
    }

    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/**
 * @return array<string, mixed>
 */
function unitik_bootstrap(bool $readBody = true, bool $enforceCsrf = true): array
{
    unitik_apply_cors();
    unitik_handle_preflight();

    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');

    unitik_start_session();
    if ($enforceCsrf) {
        unitik_enforce_csrf();
    }

    return $readBody ? unitik_read_json() : [];
}