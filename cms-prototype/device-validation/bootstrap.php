<?php

declare(strict_types=1);

ini_set('display_errors', '0');
$privateDirectory = '__PRIVATE_DIRECTORY__';
$private = realpath($privateDirectory);
$documentRoot = realpath($_SERVER['DOCUMENT_ROOT'] ?? '');
$sessions = $private === false ? false : realpath($private . '/sessions');

if (
    $private === false || is_link($privateDirectory) || $documentRoot === false || $sessions !== $private . '/sessions'
    || !is_dir($private) || !is_dir($sessions) || !is_writable($sessions)
    || is_link($private . '/oauth.json')
    || str_starts_with($private . '/', rtrim($documentRoot, '/') . '/')
    || (fileperms($private) & 0077) !== 0 || (fileperms($sessions) & 0077) !== 0
    || ini_set('session.save_handler', 'files') === false
    || ini_set('session.save_path', $sessions) === false
    || !putenv('CMS_OAUTH_CONFIG=' . $private . '/oauth.json')
) {
    http_response_code(403);
    header('Cache-Control: no-store');
    header('Content-Type: text/plain; charset=utf-8');
    exit('Request denied.');
}
require $private . '/__PRIVATE_ENTRY__';
