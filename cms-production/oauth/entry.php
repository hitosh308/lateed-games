<?php

declare(strict_types=1);

ini_set('display_errors', '0');
header('Cache-Control: no-store');
// Keep the CMS opener across the GitHub navigation and the return to this popup.
header('Cross-Origin-Opener-Policy: unsafe-none');
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('X-Robots-Tag: noindex, nofollow');

$failure = 'E_REQUEST_CONTEXT';
try {
    $route = basename(__FILE__);
    $webRoot = realpath($_SERVER['DOCUMENT_ROOT'] ?? '');
    if (
        !in_array($route, ['auth.php', 'callback.php'], true)
        || ($_SERVER['HTTPS'] ?? '') !== 'on'
        || ($_SERVER['HTTP_HOST'] ?? '') !== 'lateed-games.com'
        || ($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET'
        || $webRoot === false
        || !str_ends_with($webRoot, '/www/lateed-games')
        || __DIR__ !== $webRoot . '/cms-oauth'
    ) {
        throw new RuntimeException();
    }

    $failure = 'E_CONFIG';
    $private = dirname($webRoot, 2) . '/lateed-games-private';
    if (
        realpath($private) !== $private || !is_dir($private) || (fileperms($private) & 0777) !== 0700
        || realpath($private . '/http.php') !== $private . '/http.php'
    ) {
        throw new RuntimeException();
    }

    require $private . '/http.php';
    Lateed\CmsProduction\handle($route, $private, $failure);
} catch (Throwable) {
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_abort();
    }
    http_response_code(403);
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
    header('Content-Type: text/plain; charset=utf-8');
    echo "Request denied.\n$failure\n";
}
