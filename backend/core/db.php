<?php
declare(strict_types=1);

/**
 * UniTik Core Database Connection Module
 *
 * Establishes a persistent PDO connection to Supabase PostgreSQL using credentials
 * loaded from server environment variables or the root .env file.
 */

function unitik_db_env(string $key, string $default = ''): string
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

function db(): PDO
{
    static $pdo = null;

    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $cfg = unitik_db_config();
    $dsn = sprintf(
        'pgsql:host=%s;port=%d;dbname=%s;sslmode=%s',
        $cfg['host'],
        $cfg['port'],
        $cfg['dbname'],
        $cfg['sslmode']
    );

    $usePooler = $cfg['port'] === 6543 || str_contains($cfg['host'], 'pooler.supabase.com');

    try {
        $pdo = new PDO($dsn, $cfg['user'], $cfg['password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => $usePooler,
            PDO::ATTR_PERSISTENT => true,
            PDO::ATTR_TIMEOUT => 5,
        ]);

        // Guard against any aborted transaction left on a reused persistent socket
        if ($pdo->inTransaction()) {
            try {
                $pdo->rollBack();
            } catch (Throwable) {
                // Ignore rollback errors on stale handles
            }
        }
    } catch (PDOException $e) {
        throw new RuntimeException('Database connection failed: ' . $e->getMessage(), 0, $e);
    }

    return $pdo;
}

/**
 * Resolves database configuration from SUPABASE_DB_URL / DATABASE_URL or discrete vars.
 *
 * @return array{host: string, port: int, dbname: string, user: string, password: string, sslmode: string}
 */
function unitik_db_config(): array
{
    $url = unitik_db_env('SUPABASE_DB_URL');
    if ($url === '') {
        $url = unitik_db_env('DATABASE_URL');
    }

    if ($url !== '') {
        return unitik_config_from_url($url);
    }

    $host = unitik_db_env('SUPABASE_DB_HOST');
    $user = unitik_db_env('SUPABASE_DB_USER');
    $password = unitik_db_env('SUPABASE_DB_PASSWORD');

    if ($host === '' || $user === '') {
        throw new RuntimeException(
            'Database is not configured. Set SUPABASE_DB_URL in .env or SUPABASE_DB_HOST, SUPABASE_DB_USER, and SUPABASE_DB_PASSWORD.'
        );
    }

    $port = unitik_db_env('SUPABASE_DB_PORT');
    $name = unitik_db_env('SUPABASE_DB_NAME', 'postgres');
    $ssl = unitik_db_env('SUPABASE_DB_SSLMODE');

    return [
        'host' => $host,
        'port' => ($port !== '' && ctype_digit($port)) ? (int) $port : 6543,
        'dbname' => $name !== '' ? $name : 'postgres',
        'user' => $user,
        'password' => $password,
        'sslmode' => unitik_sslmode($host, $ssl !== '' ? $ssl : null),
    ];
}

/**
 * Parses a standard PostgreSQL connection URI into a mapped array.
 *
 * @return array{host: string, port: int, dbname: string, user: string, password: string, sslmode: string}
 */
function unitik_config_from_url(string $url): array
{
    $parts = parse_url($url);
    if ($parts === false || empty($parts['host'])) {
        throw new RuntimeException('Database URL is invalid.');
    }

    $query = [];
    if (!empty($parts['query'])) {
        parse_str((string) $parts['query'], $query);
    }

    $dbname = 'postgres';
    if (!empty($parts['path'])) {
        $trimmed = ltrim((string) $parts['path'], '/');
        if ($trimmed !== '') {
            $dbname = $trimmed;
        }
    }

    $ssl = isset($query['sslmode']) && is_string($query['sslmode']) ? $query['sslmode'] : null;

    return [
        'host' => (string) $parts['host'],
        'port' => isset($parts['port']) ? (int) $parts['port'] : 5432,
        'dbname' => $dbname,
        'user' => isset($parts['user']) ? rawurldecode((string) $parts['user']) : '',
        'password' => isset($parts['pass']) ? rawurldecode((string) $parts['pass']) : '',
        'sslmode' => unitik_sslmode((string) $parts['host'], $ssl),
    ];
}

function unitik_sslmode(string $host, ?string $explicit): string
{
    $allowed = ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'];
    if (is_string($explicit) && in_array($explicit, $allowed, true)) {
        return $explicit;
    }

    $supabase = str_contains($host, 'supabase.co') || str_contains($host, 'supabase.com');
    return $supabase ? 'require' : 'prefer';
}