<?php

// Loopback-only PHP fixture. Playwright intercepts the production host and supplies HTTPS.
$root = $_SERVER['DOCUMENT_ROOT'];
if (($_SERVER['HTTP_X_FIXTURE_HTTPS'] ?? '') === 'on') {
    $_SERVER['HTTPS'] = 'on';
}
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (in_array($path, ['/cms-oauth/auth.php', '/cms-oauth/callback.php'], true)) {
    require $root . $path;
    return;
}

if (preg_match('~\A/admin/(?:[a-zA-Z0-9.-]+/)*[a-zA-Z0-9.-]*\z~D', $path) === 1) {
    $file = realpath($root . ($path === '/admin/' ? '/admin/index.html' : $path));
    if (is_string($file) && str_starts_with($file, $root . '/admin/') && is_file($file)) {
        $types = ['html' => 'text/html', 'js' => 'text/javascript', 'css' => 'text/css', 'yml' => 'text/yaml', 'wasm' => 'application/wasm'];
        $extension = pathinfo($file, PATHINFO_EXTENSION);
        if (isset($types[$extension])) {
            foreach (file($root . '/admin/.htaccess') as $line) {
                if (preg_match('/\AHeader always set ([\w-]+) "([^"]*)"\s*\z/', $line, $match) === 1) {
                    header($match[1] . ': ' . $match[2]);
                }
            }
            header('Content-Type: ' . $types[$extension]);
            readfile($file);
            return;
        }
    }
}

http_response_code(404);
echo 'Not found.';
