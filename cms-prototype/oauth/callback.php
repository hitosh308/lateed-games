<?php

declare(strict_types=1);

namespace Lateed\CmsPrototype;

use Throwable;

require_once __DIR__ . '/http.php';

try {
    $config = prepare();
    $verifier = consumeState($_SESSION, $_GET, time());
    session_write_close();
} catch (Throwable) {
    rejectRequest();
}

try {
    $token = exchange($config, $_GET, $verifier, __NAMESPACE__ . '\githubRequest');
} catch (Throwable) {
    $token = null;
}

$nonce = base64url(random_bytes(18));
header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; base-uri 'none'; frame-ancestors 'none'");
header('Content-Type: text/html; charset=utf-8');
echo popup($config['origin'], $token, $nonce);
