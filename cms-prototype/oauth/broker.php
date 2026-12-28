<?php

declare(strict_types=1);

namespace Lateed\CmsPrototype;

use RuntimeException;

const AUTHORIZE = 'https://github.com/login/oauth/authorize';
const TOKEN = 'https://github.com/login/oauth/access_token';
const API = 'https://api.github.com';
// Decap's popup sends this value in all modes. Only OAuth Apps request it from GitHub.
const SCOPE = 'public_repo';
const APP_TOKEN_MAX_TTL = 28800;
const STATE_TTL = 300;

final class OAuthRejected extends RuntimeException {}

enum ExchangeStage: string
{
    case Authorization = 'E_GITHUB_AUTHORIZATION';
    case Token = 'E_TOKEN_EXCHANGE';
    case User = 'E_USER_CHECK';
    case Installation = 'E_APP_INSTALLATION';
    case InstallationRepositories = 'E_APP_REPOSITORIES';
    case Repository = 'E_REPOSITORY_ACCESS';
}

function base64url(string $value): string
{
    return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
}

function config(array $input): array
{
    $origin = $input['origin'] ?? '';
    $repo = $input['repository'] ?? '';
    if (
        !is_string($origin) || !preg_match('/\Ahttps:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\z/D', $origin)
        || !is_string($repo) || !preg_match('/\A[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\z/D', $repo)
        || in_array(basename($repo), ['.', '..'], true)
    ) {
        throw new OAuthRejected('Invalid OAuth configuration.');
    }
    foreach (['client_id', 'client_secret'] as $key) {
        if (!is_string($input[$key] ?? null) || $input[$key] === '') {
            throw new OAuthRejected('Missing OAuth credentials.');
        }
    }

    $mode = $input['auth_mode'] ?? 'oauth_app';
    if (!in_array($mode, ['oauth_app', 'github_app', 'github_app_owner'], true)) {
        throw new OAuthRejected('Invalid authentication mode.');
    }
    if ($mode === 'github_app_owner') {
        if (!is_int($input['owner_id'] ?? null) || $input['owner_id'] < 1 || array_key_exists('editor_ids', $input)) {
            throw new OAuthRejected('Owner mode requires one numeric owner ID.');
        }
    } else {
        $ids = $input['editor_ids'] ?? [];
        if (
            array_key_exists('owner_id', $input) || !is_array($ids) || $ids === []
            || array_filter($ids, fn ($id) => !is_int($id) || $id < 1) !== []
        ) {
            throw new OAuthRejected('Invalid editor allowlist.');
        }
    }
    if ($mode !== 'oauth_app') {
        foreach (['installation_id', 'repository_id'] as $key) {
            if (!is_int($input[$key] ?? null) || $input[$key] < 1) {
                throw new OAuthRejected('GitHub App requires installation and repository IDs.');
            }
        }
    }

    $input['auth_mode'] = $mode;
    $input['host'] = parse_url($origin, PHP_URL_HOST);
    $input['redirect_uri'] = $origin . '/cms-oauth/callback.php';
    return $input;
}

function startAllowed(array $config, array $query, array $server): bool
{
    return ($query['provider'] ?? null) === 'github'
        && ($query['site_id'] ?? null) === $config['host']
        && ($query['scope'] ?? null) === SCOPE
        && ($server['HTTP_SEC_FETCH_SITE'] ?? null) === 'same-origin'
        && ($server['HTTP_SEC_FETCH_MODE'] ?? null) === 'navigate'
        && ($server['HTTP_SEC_FETCH_DEST'] ?? null) === 'document'
        && ($server['HTTP_ORIGIN'] ?? $config['origin']) === $config['origin'];
}

function begin(array $config, array &$session, int $now): string
{
    $state = base64url(random_bytes(32));
    $verifier = base64url(random_bytes(32));
    $session['oauth'] = ['state' => $state, 'verifier' => $verifier, 'expires' => $now + STATE_TTL];

    $params = [
        'client_id' => $config['client_id'],
        'redirect_uri' => $config['redirect_uri'],
        'state' => $state,
        'code_challenge' => base64url(hash('sha256', $verifier, true)),
        'code_challenge_method' => 'S256',
    ];
    if ($config['auth_mode'] === 'oauth_app') {
        $params['scope'] = SCOPE;
    }
    return AUTHORIZE . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
}

function consumeState(array &$session, array $query, int $now): string
{
    $pending = $session['oauth'] ?? null;
    $state = $query['state'] ?? null;
    if (
        !is_array($pending) || !is_string($state) || strlen($state) !== 43
        || $pending['expires'] <= $now || !hash_equals($pending['state'], $state)
    ) {
        throw new OAuthRejected('Invalid or expired OAuth state.');
    }
    unset($session['oauth']);
    return $pending['verifier'];
}

function exchange(
    array $config,
    array $query,
    string $verifier,
    callable $github,
    ?ExchangeStage &$stage = null,
): string {
    $stage = ExchangeStage::Authorization;
    $code = $query['code'] ?? null;
    if (isset($query['error']) || !is_string($code) || !preg_match('/\A[A-Za-z0-9_-]{1,256}\z/D', $code)) {
        throw new OAuthRejected('GitHub did not authorize the request.');
    }

    $stage = ExchangeStage::Token;
    $result = $github(TOKEN, [
        'client_id' => $config['client_id'],
        'client_secret' => $config['client_secret'],
        'code' => $code,
        'code_verifier' => $verifier,
        'redirect_uri' => $config['redirect_uri'],
    ], null);

    $appMode = $config['auth_mode'] !== 'oauth_app';
    $ownerMode = $config['auth_mode'] === 'github_app_owner';
    $token = $result['access_token'] ?? null;
    $type = $result['token_type'] ?? null;
    if (
        !is_string($token) || !preg_match('/\A[A-Za-z0-9_]{1,512}\z/D', $token)
        || !is_string($type) || strcasecmp($type, 'bearer') !== 0
        || ($result['scope'] ?? null) !== ($appMode ? '' : SCOPE)
    ) {
        throw new OAuthRejected('GitHub returned an invalid token or scope.');
    }

    if ($appMode) {
        $ttl = $result['expires_in'] ?? null;
        if (!preg_match('/\Aghu_[A-Za-z0-9_]+\z/D', $token) || !is_int($ttl) || $ttl < 1 || $ttl > APP_TOKEN_MAX_TTL) {
            throw new OAuthRejected('Expected an expiring GitHub App user token.');
        }
    }

    $stage = ExchangeStage::User;
    $user = $github(API . '/user', null, $token);
    $allowed = $ownerMode
        ? isOwner($user, $config['owner_id'])
        : in_array($user['id'] ?? null, $config['editor_ids'], true);
    if (!$allowed) {
        throw new OAuthRejected('GitHub user is unauthorized.');
    }

    if ($appMode) {
        assertAppInstallation($config, $token, $github, $stage);
    }

    $stage = ExchangeStage::Repository;
    $repo = $github(API . '/repos/' . $config['repository'], null, $token);
    $name = $repo['full_name'] ?? null;
    $permissions = $repo['permissions'] ?? [];
    if (
        !is_string($name) || strcasecmp($name, $config['repository']) !== 0
        || ($appMode && ($repo['id'] ?? null) !== $config['repository_id'])
        || ($repo['private'] ?? true) !== false
        || ($permissions['push'] ?? false) !== true
    ) {
        throw new OAuthRejected('GitHub user must have write access to the configured public repository.');
    }
    if ($ownerMode) {
        if (!isOwner($repo['owner'] ?? null, $config['owner_id'])) {
            throw new OAuthRejected('The configured repository must belong to the owner.');
        }
    } elseif (($permissions['maintain'] ?? true) !== false || ($permissions['admin'] ?? true) !== false) {
        throw new OAuthRejected('Editor must have non-administrative access.');
    }

    return $token;
}

function isOwner(mixed $account, int $ownerId): bool
{
    return is_array($account) && ($account['id'] ?? null) === $ownerId && ($account['type'] ?? null) === 'User';
}

function assertAppInstallation(array $config, string $token, callable $github, ?ExchangeStage &$stage = null): void
{
    $stage = ExchangeStage::Installation;
    $installations = $github(API . '/user/installations?per_page=2', null, $token);
    $items = $installations['installations'] ?? null;
    $installation = $items[0] ?? [];
    $permissions = $installation['permissions'] ?? null;
    if (
        ($installations['total_count'] ?? null) !== 1
        || !is_array($items) || count($items) !== 1
        || ($installation['id'] ?? null) !== $config['installation_id']
        || ($installation['repository_selection'] ?? null) !== 'selected'
        || ($installation['suspended_at'] ?? null) !== null
        || !is_array($permissions) || count($permissions) !== 3
        || ($permissions['metadata'] ?? null) !== 'read'
        || ($permissions['contents'] ?? null) !== 'write'
        || ($permissions['pull_requests'] ?? null) !== 'write'
    ) {
        throw new OAuthRejected('Expected the configured repository-limited GitHub App installation.');
    }
    if ($config['auth_mode'] === 'github_app_owner' && !isOwner($installation['account'] ?? null, $config['owner_id'])) {
        throw new OAuthRejected('GitHub App must be installed on the owner account.');
    }

    $stage = ExchangeStage::InstallationRepositories;
    $repositories = $github(API . '/user/installations/' . $config['installation_id'] . '/repositories?per_page=2', null, $token);
    $items = $repositories['repositories'] ?? null;
    if (
        ($repositories['total_count'] ?? null) !== 1
        || !is_array($items) || count($items) !== 1
        || ($items[0]['id'] ?? null) !== $config['repository_id']
    ) {
        throw new OAuthRejected('GitHub App user token must have access to the configured repository only.');
    }
}

function popupMessage(?string $token, ?ExchangeStage $failureStage = null): string
{
    if ($token !== null) {
        return 'authorization:github:success:' . json_encode(['token' => $token, 'provider' => 'github'], JSON_THROW_ON_ERROR);
    }
    $message = 'GitHub authorization failed.';
    if ($failureStage !== null) {
        $message .= ' ' . $failureStage->value;
    }
    return 'authorization:github:error:' . json_encode(['message' => $message], JSON_THROW_ON_ERROR);
}

function popup(string $origin, ?string $token, string $nonce, string $title = 'GitHub 認証 | CMS 技術試作'): string
{
    $handshake = 'authorizing:github';
    $encode = fn (string $value) => json_encode($value, JSON_HEX_TAG | JSON_THROW_ON_ERROR);
    $jsOrigin = $encode($origin);
    $jsHandshake = $encode($handshake);
    $jsMessage = $encode(popupMessage($token));
    $htmlTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');

    return <<<HTML
    <!doctype html>
    <html lang="ja">
    <meta charset="utf-8">
    <title>$htmlTitle</title>
    <p>CMS 管理画面に戻って認証結果を確認してください。</p>
    <script nonce="$nonce">
      (() => {
        const opener = window.opener;
        if (!opener) return;
        const origin = $jsOrigin;
        const handshake = $jsHandshake;
        const timer = setTimeout(() => window.removeEventListener('message', receive), 15000);
        function receive(event) {
          if (event.source !== opener || event.origin !== origin || event.data !== handshake) return;
          clearTimeout(timer);
          window.removeEventListener('message', receive);
          opener.postMessage($jsMessage, origin);
        }
        window.addEventListener('message', receive);
        opener.postMessage(handshake, origin);
      })();
    </script>
    </html>
    HTML;
}
