<?php

declare(strict_types=1);

namespace Lateed\CmsProduction;

use Lateed\CmsPrototype as Broker;
use RuntimeException;
use Throwable;

require_once __DIR__ . '/broker.php';
require_once __DIR__ . '/github.php';

const ORIGIN = 'https://lateed-games.com';
const REPOSITORY = 'hitosh308/lateed-games';
const COOKIE = '__Host-LateedCmsOAuth';

function productionConfig(string $private): array
{
    $path = $private . '/oauth.json';
    if (realpath($path) !== $path || !is_file($path) || (fileperms($path) & 0777) !== 0600) {
        throw new RuntimeException('Private OAuth configuration unavailable.');
    }
    $settings = json_decode(file_get_contents($path), true, flags: JSON_THROW_ON_ERROR);
    $keys = ['client_id', 'client_secret', 'owner_id', 'installation_id', 'repository_id'];
    if (!is_array($settings) || count($settings) !== count($keys) || array_diff($keys, array_keys($settings))) {
        throw new RuntimeException('Unexpected OAuth configuration.');
    }
    return Broker\config($settings + [
        'auth_mode' => 'github_app_owner',
        'origin' => ORIGIN,
        'repository' => REPOSITORY,
    ]);
}

function openSession(string $private): void
{
    $sessions = $private . '/sessions';
    if (
        realpath($sessions) !== $sessions || !is_dir($sessions) || !is_writable($sessions)
        || (fileperms($sessions) & 0777) !== 0700
        || !session_start([
            'name' => COOKIE,
            'save_handler' => 'files',
            'save_path' => $sessions,
            'gc_maxlifetime' => Broker\STATE_TTL,
            'gc_probability' => 1,
            'gc_divisor' => 100,
            'cookie_secure' => true,
            'cookie_httponly' => true,
            'cookie_samesite' => 'Lax',
            'cookie_path' => '/',
            'cookie_domain' => '',
            'cookie_lifetime' => 0,
            'use_strict_mode' => 1,
            'use_cookies' => 1,
            'use_only_cookies' => 1,
            'use_trans_sid' => 0,
            'cache_limiter' => '',
        ])
    ) {
        throw new RuntimeException('Session unavailable.');
    }
}

function handle(string $route, string $private): void
{
    $config = productionConfig($private);
    if ($route === 'auth.php') {
        if (!Broker\startAllowed($config, $_GET, $_SERVER)) {
            throw new RuntimeException('Invalid authorization request.');
        }
        openSession($private);
        if (!session_regenerate_id(true)) {
            throw new RuntimeException('Session unavailable.');
        }
        $url = Broker\begin($config, $_SESSION, time());
        if (!session_write_close()) {
            throw new RuntimeException('Session unavailable.');
        }
        header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
        header('Location: ' . $url, true, 302);
        return;
    }

    if (!is_string($_COOKIE[COOKIE] ?? null) || !is_string($_GET['state'] ?? null)) {
        throw new RuntimeException('OAuth state missing.');
    }
    openSession($private);
    $verifier = Broker\consumeState($_SESSION, $_GET, time());
    if (!session_destroy()) {
        throw new RuntimeException('Session unavailable.');
    }
    setcookie(COOKIE, '', [
        'expires' => 1, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax',
    ]);

    try {
        $token = Broker\exchange($config, $_GET, $verifier, __NAMESPACE__ . '\\githubRequest');
    } catch (Throwable) {
        $token = null;
    }

    $nonce = Broker\base64url(random_bytes(18));
    header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; base-uri 'none'; frame-ancestors 'none'");
    header('Content-Type: text/html; charset=utf-8');
    echo Broker\popup(ORIGIN, $token, $nonce, 'GitHub 認証 | LATEED GAMES');
}
