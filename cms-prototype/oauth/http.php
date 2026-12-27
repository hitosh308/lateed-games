<?php

declare(strict_types=1);

namespace Lateed\CmsPrototype;

require_once __DIR__ . '/broker.php';

function privateConfig(): array
{
    $path = realpath((string) getenv('CMS_OAUTH_CONFIG'));
    $root = realpath($_SERVER['DOCUMENT_ROOT'] ?? '');
    if (
        $path === false || $root === false || !is_file($path)
        || str_starts_with($path, rtrim($root, '/') . '/')
        || (fileperms($path) & 0077) !== 0
    ) {
        throw new OAuthRejected('OAuth configuration must be outside the document root and private.');
    }

    return config(json_decode(file_get_contents($path), true, flags: JSON_THROW_ON_ERROR));
}

function prepare(): array
{
    ini_set('display_errors', '0');
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');

    $config = privateConfig();
    if (
        ($_SERVER['HTTPS'] ?? '') !== 'on' || ($_SERVER['HTTP_HOST'] ?? '') !== $config['host']
        || ($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET'
    ) {
        throw new OAuthRejected('Invalid request.');
    }
    if (!session_start([
        'name' => '__Host-LateedCmsOAuth',
        'cookie_secure' => true,
        'cookie_httponly' => true,
        'cookie_samesite' => 'Lax',
        'cookie_path' => '/',
        'cookie_domain' => '',
        'use_strict_mode' => 1,
        'use_only_cookies' => 1,
        'cache_limiter' => '',
    ])) {
        throw new OAuthRejected('Session unavailable.');
    }

    return $config;
}

function githubRequest(string $url, ?array $body, ?string $token): array
{
    $headers = ['Accept: application/json', 'X-GitHub-Api-Version: 2022-11-28'];
    if ($token !== null) {
        $headers[] = 'Authorization: Bearer ' . $token;
    }
    $request = curl_init($url);
    curl_setopt_array($request, [
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_USERAGENT => 'LATEED-GAMES-Decap-OAuth-Prototype',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 12,
    ]);
    if ($body !== null) {
        curl_setopt($request, CURLOPT_POST, true);
        curl_setopt($request, CURLOPT_POSTFIELDS, http_build_query($body));
    }

    $response = curl_exec($request);
    if (!is_string($response) || curl_getinfo($request, CURLINFO_RESPONSE_CODE) !== 200) {
        throw new OAuthRejected('GitHub request failed.');
    }
    $result = json_decode($response, true, flags: JSON_THROW_ON_ERROR);
    if (!is_array($result) || isset($result['error'])) {
        throw new OAuthRejected('GitHub returned an unexpected response.');
    }
    return $result;
}

function rejectRequest(): never
{
    http_response_code(403);
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
    header('Content-Type: text/plain; charset=utf-8');
    exit('Request denied.');
}
