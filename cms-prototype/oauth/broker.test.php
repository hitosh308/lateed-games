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
function mockGitHub(array $tokenResponse, array $identity, array $repo, string $verifier, array $extra = []): callable
{
    return function (string $url, ?array $body, ?string $token) use ($tokenResponse, $identity, $repo, $verifier, $extra) {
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
        check($body === null && $token === $tokenResponse['access_token'], 'Unexpected API request');
        return match ($url) {
            API . '/user' => $identity,
            API . '/repos/example/cms-test' => $repo,
            default => $extra[$url] ?? throw new LogicException('Unexpected GitHub API URL'),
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

rejects(fn () => config(['auth_mode' => 'unknown'] + $settings), 'Unknown mode accepted');
rejects(fn () => config(['auth_mode' => 'github_app'] + $settings), 'Missing App IDs accepted');
$app = config(['auth_mode' => 'github_app', 'installation_id' => 250, 'repository_id' => 90] + $settings);
$appSession = [];
parse_str(parse_url(begin($app, $appSession, 1000), PHP_URL_QUERY), $appQuery);
check(!array_key_exists('scope', $appQuery), 'OAuth scope was sent to GitHub App');
check($appQuery['redirect_uri'] === $query['redirect_uri'] && $appQuery['code_challenge_method'] === 'S256', 'Unexpected App authorization options');
$appVerifier = consumeState($appSession, $appQuery, 1001);
check($appQuery['code_challenge'] === base64url(hash('sha256', $appVerifier, true)), 'App PKCE verifier mismatch');
$appResponse = ['access_token' => 'ghu_mock_editor', 'token_type' => 'bearer', 'scope' => '', 'expires_in' => 28800, 'refresh_token' => 'mock_refresh_value'];
$installationPath = API . '/user/installations?per_page=2';
$repositoriesPath = API . '/user/installations/250/repositories?per_page=2';
$installation = [
    'id' => 250,
    'repository_selection' => 'selected',
    'permissions' => ['contents' => 'write', 'metadata' => 'read', 'pull_requests' => 'write'],
];
$appEndpoints = [
    $installationPath => ['total_count' => 1, 'installations' => [$installation]],
    $repositoriesPath => ['total_count' => 1, 'repositories' => [['id' => 90]]],
];
$appRepo = ['id' => 90] + $repo;
$appTransport = mockGitHub($appResponse, ['id' => 42], $appRepo, $appVerifier, $appEndpoints);
check(exchange($app, $callback, $appVerifier, $appTransport) === $appResponse['access_token'], 'Allowed App editor denied');
foreach ([
    'OAuth App token' => $tokenResponse,
    'installation token' => ['access_token' => 'ghs_mock_installation'] + $appResponse,
    'nonempty App scope' => ['scope' => 'public_repo'] + $appResponse,
    'expired App token' => ['expires_in' => 0] + $appResponse,
    'overlong App expiry' => ['expires_in' => 28801] + $appResponse,
    'nonexpiring App token' => array_diff_key($appResponse, ['expires_in' => true]),
] as $case => $response) {
    // No identity or repository requests should follow rejection of the exchange response.
    $transport = function (string $url) use ($response): array {
        check($url === TOKEN, 'Queried GitHub after receiving an invalid token');
        return $response;
    };
    rejects(fn () => exchange($app, $callback, $appVerifier, $transport), "Accepted $case");
}
foreach ([
    'no installation' => [$installationPath => ['total_count' => 0, 'installations' => []]],
    'wrong installation' => [$installationPath => ['total_count' => 1, 'installations' => [['id' => 251] + $installation]]],
    'multiple installations' => [$installationPath => ['total_count' => 2, 'installations' => [$installation]]],
    'inconsistent installation count' => [$installationPath => ['total_count' => 1, 'installations' => [$installation, $installation]]],
    'all repositories selected' => [$installationPath => ['total_count' => 1, 'installations' => [['repository_selection' => 'all'] + $installation]]],
    'suspended installation' => [$installationPath => ['total_count' => 1, 'installations' => [['suspended_at' => '2026-01-01T00:00:00Z'] + $installation]]],
    'broader permissions' => [$installationPath => ['total_count' => 1, 'installations' => [['permissions' => ['issues' => 'write'] + $installation['permissions']] + $installation]]],
    'insufficient permissions' => [$installationPath => ['total_count' => 1, 'installations' => [['permissions' => ['contents' => 'read'] + $installation['permissions']] + $installation]]],
    'repository outside installation' => [$repositoriesPath => ['total_count' => 1, 'repositories' => [['id' => 91]]]],
    'multiple installed repositories accessible to the user' => [$repositoriesPath => ['total_count' => 2, 'repositories' => [['id' => 90], ['id' => 91]]]],
    'inconsistent repository count' => [$repositoriesPath => ['total_count' => 1, 'repositories' => [['id' => 90], ['id' => 91]]]],
] as $case => $endpoints) {
    $transport = mockGitHub($appResponse, ['id' => 42], $appRepo, $appVerifier, $endpoints + $appEndpoints);
    rejects(fn () => exchange($app, $callback, $appVerifier, $transport), "Accepted $case");
}
$unknownEditor = mockGitHub($appResponse, ['id' => 43], $appRepo, $appVerifier, $appEndpoints);
rejects(fn () => exchange($app, $callback, $appVerifier, $unknownEditor), 'Unknown App editor accepted');
$renamedTarget = mockGitHub($appResponse, ['id' => 42], ['id' => 91] + $appRepo, $appVerifier, $appEndpoints);
rejects(fn () => exchange($app, $callback, $appVerifier, $renamedTarget), 'Different repository at the same name accepted');

$ownerInput = ['auth_mode' => 'github_app_owner', 'owner_id' => 42] + array_diff_key($app, ['editor_ids' => true]);
$ownerConfig = config($ownerInput);
foreach (['owner_id', 'installation_id', 'repository_id'] as $key) {
    rejects(fn () => config(array_diff_key($ownerInput, [$key => true])), "Missing $key accepted in owner mode");
    rejects(fn () => config([$key => (string) $ownerInput[$key]] + $ownerInput), "String $key accepted in owner mode");
}
rejects(fn () => config(['owner_id' => 0] + $ownerInput), 'Nonpositive owner ID accepted');
rejects(fn () => config(['editor_ids' => [42, 43]] + $ownerInput), 'Mixed owner and editor configuration accepted');
rejects(fn () => config(['owner_id' => 42] + $app), 'Owner ID accepted by editor mode');
$ownerSession = [];
parse_str(parse_url(begin($ownerConfig, $ownerSession, 1000), PHP_URL_QUERY), $ownerQuery);
check(!array_key_exists('scope', $ownerQuery), 'OAuth scope was sent in owner mode');
$ownerVerifier = consumeState($ownerSession, $ownerQuery, 1001);
$account = ['id' => 42, 'type' => 'User'];
$ownerResponse = ['access_token' => 'ghu_mock_owner'] + $appResponse;
$ownerInstallation = ['account' => $account, 'suspended_at' => null] + $installation;
$ownerEndpoints = [$installationPath => ['total_count' => 1, 'installations' => [$ownerInstallation]]] + $appEndpoints;
$ownerRepo = ['owner' => $account, 'permissions' => ['push' => true, 'admin' => true, 'maintain' => true]] + $appRepo;
$ownerTransport = mockGitHub($ownerResponse, $account, $ownerRepo, $ownerVerifier, $ownerEndpoints);
$ownerToken = exchange($ownerConfig, $callback, $ownerVerifier, $ownerTransport);
check($ownerToken === $ownerResponse['access_token'], 'Repository owner denied');
$scopedRepo = ['permissions' => ['push' => true, 'admin' => false, 'maintain' => false]] + $ownerRepo;
$scopedTransport = mockGitHub($ownerResponse, $account, $scopedRepo, $ownerVerifier, $ownerEndpoints);
check(exchange($ownerConfig, $callback, $ownerVerifier, $scopedTransport) === $ownerToken, 'Scoped repository owner denied');
rejects(fn () => exchange($app, $callback, $ownerVerifier, $ownerTransport), 'Admin accepted by editor mode');

foreach ([
    'different user' => mockGitHub($ownerResponse, ['id' => 43] + $account, $ownerRepo, $ownerVerifier),
    'string user ID' => mockGitHub($ownerResponse, ['id' => '42'] + $account, $ownerRepo, $ownerVerifier),
    'non-human account' => mockGitHub($ownerResponse, ['type' => 'Bot'] + $account, $ownerRepo, $ownerVerifier),
    'different repository owner' => mockGitHub($ownerResponse, $account, ['owner' => ['id' => 43] + $account] + $ownerRepo, $ownerVerifier, $ownerEndpoints),
    'organization repository' => mockGitHub($ownerResponse, $account, ['owner' => ['type' => 'Organization'] + $account] + $ownerRepo, $ownerVerifier, $ownerEndpoints),
    'missing push permission' => mockGitHub($ownerResponse, $account, ['permissions' => ['admin' => true]] + $ownerRepo, $ownerVerifier, $ownerEndpoints),
    'foreign App installation' => mockGitHub($ownerResponse, $account, $ownerRepo, $ownerVerifier, [
        $installationPath => ['total_count' => 1, 'installations' => [['account' => ['id' => 43] + $account] + $ownerInstallation]],
    ] + $ownerEndpoints),
    'missing installation account' => mockGitHub($ownerResponse, $account, $ownerRepo, $ownerVerifier, $appEndpoints),
] as $case => $transport) {
    rejects(fn () => exchange($ownerConfig, $callback, $ownerVerifier, $transport), "Owner mode accepted $case");
}

foreach ([
    [ExchangeStage::Authorization, ['error' => 'access_denied'], $ownerTransport],
    [ExchangeStage::Token, $callback, fn () => throw new \RuntimeException('Mock exchange failure')],
    [ExchangeStage::User, $callback, mockGitHub($ownerResponse, ['id' => 43] + $account, $ownerRepo, $ownerVerifier)],
    [ExchangeStage::Installation, $callback, mockGitHub($ownerResponse, $account, $ownerRepo, $ownerVerifier, $appEndpoints)],
    [ExchangeStage::InstallationRepositories, $callback, mockGitHub($ownerResponse, $account, $ownerRepo, $ownerVerifier, [
        $repositoriesPath => ['total_count' => 0, 'repositories' => []],
    ] + $ownerEndpoints)],
    [ExchangeStage::Repository, $callback, mockGitHub($ownerResponse, $account, ['private' => true] + $ownerRepo, $ownerVerifier, $ownerEndpoints)],
] as [$expected, $params, $transport]) {
    $stage = null;
    try {
        exchange($ownerConfig, $params, $ownerVerifier, $transport, $stage);
        throw new LogicException('Accepted request at ' . $expected->value);
    } catch (\RuntimeException) {
        check($stage === $expected, 'Unexpected diagnostic stage for ' . $expected->value);
    }
}

$success = popup($settings['origin'], $ownerToken, 'test-nonce');
$error = popup($settings['origin'], null, 'test-nonce');
check(str_contains($success, 'authorizing:github'), 'Missing Decap handshake');
check(str_contains($success, 'authorization:github:success:'), 'Missing Decap success message');
check(str_contains($error, 'authorization:github:error:'), 'Missing Decap error message');
check(str_contains($success, 'event.source !== opener || event.origin !== origin || event.data !== handshake'), 'Missing popup guards');
check(str_contains($success, $ownerToken), 'Missing App user token in success popup');
check(!str_contains($error, $ownerToken) && !str_contains($success, 'mock-secret') && !str_contains($success, $appResponse['refresh_token']), 'Unexpected secret in popup');
echo "OAuth App, GitHub App editor and owner mock checks passed.\n";
