<?php

declare(strict_types=1);

namespace Lateed\CmsPrototype;

use LogicException;

require_once __DIR__ . '/broker.php';

function check(bool $ok, string $message): void
{
    if (!$ok) {
        throw new LogicException($message);
    }
}

function rejects(callable $run, string $message): void
{
    try {
        $run();
    } catch (OAuthRejected) {
        return;
    }
    throw new LogicException($message);
}

$settings = config([
    'origin' => 'https://cms.example.invalid',
    'repository' => 'example/cms-test',
    'client_id' => 'mock-client',
    'client_secret' => 'mock-secret',
    'editor_ids' => [42],
]);

rejects(fn () => config(['origin' => 'https://cms.example.invalid/path'] + $settings), 'Origin path accepted');
rejects(fn () => config(['editor_ids' => []] + $settings), 'Empty allowlist accepted');
$server = [
    'HTTP_SEC_FETCH_SITE' => 'same-origin',
    'HTTP_SEC_FETCH_MODE' => 'navigate',
    'HTTP_SEC_FETCH_DEST' => 'document',
];
$start = ['provider' => 'github', 'site_id' => 'cms.example.invalid', 'scope' => SCOPE];
check(startAllowed($settings, $start, $server), 'Valid popup start denied');
check(!startAllowed($settings, ['scope' => 'repo'] + $start, $server), 'Broader scope accepted');
check(!startAllowed($settings, ['site_id' => 'outside.example.invalid'] + $start, $server), 'Unexpected site accepted');
check(!startAllowed($settings, $start, ['HTTP_SEC_FETCH_SITE' => 'cross-site'] + $server), 'Cross-site start accepted');
check(!startAllowed($settings, $start, ['HTTP_SEC_FETCH_DEST' => 'iframe'] + $server), 'Framed start accepted');
check(!startAllowed($settings, $start, ['HTTP_ORIGIN' => 'https://outside.example.invalid'] + $server), 'Foreign Origin accepted');
check(!startAllowed($settings, $start, []), 'Missing Fetch Metadata accepted');

$session = [];
$url = begin($settings, $session, 1000);
parse_str(parse_url($url, PHP_URL_QUERY), $query);
check(str_starts_with($url, AUTHORIZE . '?'), 'Unexpected authorization host');
check($query['redirect_uri'] === 'https://cms.example.invalid/cms-oauth/callback.php', 'Unexpected callback URI');
check($query['scope'] === SCOPE && $query['code_challenge_method'] === 'S256', 'Unexpected authorization options');
check(!str_contains($url, 'mock-secret') && !str_contains($url, $session['oauth']['verifier']), 'Secret in authorize URL');
rejects(fn () => consumeState($session, [], 1001), 'Missing state accepted');
rejects(fn () => consumeState($session, ['state' => [$query['state']]], 1001), 'Array state accepted');
rejects(fn () => consumeState($session, ['state' => str_repeat('x', 43)], 1001), 'Wrong state accepted');
rejects(fn () => consumeState($session, $query, 1300), 'Expired state accepted');
$unrelatedSession = [];
rejects(fn () => consumeState($unrelatedSession, $query, 1001), 'State accepted in another session');
$verifier = consumeState($session, $query, 1001);
check($query['code_challenge'] === base64url(hash('sha256', $verifier, true)), 'PKCE verifier mismatch');
rejects(fn () => consumeState($session, $query, 1002), 'Replayed state accepted');

$tokenResponse = ['access_token' => 'mock_editor_token', 'token_type' => 'bearer', 'scope' => SCOPE];
$repo = [
    'full_name' => 'example/cms-test',
    'private' => false,
    'permissions' => ['push' => true, 'admin' => false, 'maintain' => false],
];
function mockGitHub(array $tokenResponse, array $identity, array $repo, string $verifier): callable
{
    return function (string $url, ?array $body, ?string $token) use ($tokenResponse, $identity, $repo, $verifier) {
        if ($url === TOKEN) {
            check($token === null && $body === [
                'client_id' => 'mock-client',
                'client_secret' => 'mock-secret',
                'code' => 'mock-code',
                'code_verifier' => $verifier,
                'redirect_uri' => 'https://cms.example.invalid/cms-oauth/callback.php',
            ], 'Unexpected exchange request');
            return $tokenResponse;
        }
        check($body === null && $token === 'mock_editor_token', 'Unexpected API request');
        return match ($url) {
            API . '/user' => $identity,
            API . '/repos/example/cms-test' => $repo,
            default => throw new LogicException('Unexpected GitHub API URL'),
        };
    };
}

$callback = ['code' => 'mock-code', 'redirect_uri' => 'https://outside.example.invalid'];
$mock = mockGitHub($tokenResponse, ['id' => 42], $repo, $verifier);
check(exchange($settings, $callback, $verifier, $mock) === 'mock_editor_token', 'Allowed editor denied');
rejects(fn () => exchange($settings, ['error' => 'access_denied'], $verifier, $mock), 'GitHub denial accepted');
$deny = [
    'broader token scope' => mockGitHub(['scope' => 'repo,public_repo'] + $tokenResponse, ['id' => 42], $repo, $verifier),
    'unknown editor' => mockGitHub($tokenResponse, ['id' => 43], $repo, $verifier),
    'private repository' => mockGitHub($tokenResponse, ['id' => 42], ['private' => true] + $repo, $verifier),
    'wrong repository' => mockGitHub($tokenResponse, ['id' => 42], ['full_name' => 'example/other'] + $repo, $verifier),
    'reader' => mockGitHub($tokenResponse, ['id' => 42], ['permissions' => ['push' => false]] + $repo, $verifier),
    'admin' => mockGitHub($tokenResponse, ['id' => 42], ['permissions' => ['admin' => true] + $repo['permissions']] + $repo, $verifier),
    'maintainer' => mockGitHub($tokenResponse, ['id' => 42], ['permissions' => ['maintain' => true] + $repo['permissions']] + $repo, $verifier),
    'API failure' => fn () => throw new OAuthRejected('Simulated GitHub API failure.'),
];
foreach ($deny as $case => $transport) {
    rejects(fn () => exchange($settings, $callback, $verifier, $transport), "Accepted $case");
}

$success = popup($settings['origin'], 'mock_editor_token', 'test-nonce');
$error = popup($settings['origin'], null, 'test-nonce');
check(str_contains($success, 'authorizing:github'), 'Missing Decap handshake');
check(str_contains($success, 'authorization:github:success:'), 'Missing Decap success message');
check(str_contains($error, 'authorization:github:error:'), 'Missing Decap error message');
check(str_contains($success, 'event.source !== opener || event.origin !== origin || event.data !== handshake'), 'Missing popup guards');
check(!str_contains($error, 'mock_editor_token') && !str_contains($success, 'mock-secret'), 'Unexpected secret in popup');
echo "OAuth mock checks passed.\n";
