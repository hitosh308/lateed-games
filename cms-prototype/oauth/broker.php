<?php

declare(strict_types=1);

namespace Lateed\CmsPrototype;

use RuntimeException;

const AUTHORIZE = 'https://github.com/login/oauth/authorize';
const TOKEN = 'https://github.com/login/oauth/access_token';
const API = 'https://api.github.com';
const SCOPE = 'public_repo';
const STATE_TTL = 300;

final class OAuthRejected extends RuntimeException {}

function base64url(string $value): string
{
    return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
}

function config(array $input): array
{
    $origin = $input['origin'] ?? '';
    $repo = $input['repository'] ?? '';
    $ids = $input['editor_ids'] ?? [];
    if (
        !is_string($origin) || !preg_match('/\Ahttps:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\z/D', $origin)
        || !is_string($repo) || !preg_match('/\A[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\z/D', $repo)
        || in_array(basename($repo), ['.', '..'], true)
        || !is_array($ids) || $ids === []
        || array_filter($ids, fn ($id) => !is_int($id) || $id < 1) !== []
    ) {
        throw new OAuthRejected('Invalid OAuth configuration.');
    }
    foreach (['client_id', 'client_secret'] as $key) {
        if (!is_string($input[$key] ?? null) || $input[$key] === '') {
            throw new OAuthRejected('Missing OAuth credentials.');
        }
    }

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

    return AUTHORIZE . '?' . http_build_query([
        'client_id' => $config['client_id'],
        'redirect_uri' => $config['redirect_uri'],
        'scope' => SCOPE,
        'state' => $state,
        'code_challenge' => base64url(hash('sha256', $verifier, true)),
        'code_challenge_method' => 'S256',
    ], '', '&', PHP_QUERY_RFC3986);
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

function exchange(array $config, array $query, string $verifier, callable $github): string
{
    $code = $query['code'] ?? null;
    if (isset($query['error']) || !is_string($code) || !preg_match('/\A[A-Za-z0-9_-]{1,256}\z/D', $code)) {
        throw new OAuthRejected('GitHub did not authorize the request.');
    }

    $result = $github(TOKEN, [
        'client_id' => $config['client_id'],
        'client_secret' => $config['client_secret'],
        'code' => $code,
        'code_verifier' => $verifier,
        'redirect_uri' => $config['redirect_uri'],
    ], null);

    $token = $result['access_token'] ?? null;
    if (
        !is_string($token) || !preg_match('/\A[A-Za-z0-9_]{1,512}\z/D', $token)
        || strtolower((string) ($result['token_type'] ?? '')) !== 'bearer'
        || ($result['scope'] ?? null) !== SCOPE
    ) {
        throw new OAuthRejected('GitHub returned an invalid token or scope.');
    }

    $user = $github(API . '/user', null, $token);
    if (!in_array($user['id'] ?? null, $config['editor_ids'], true)) {
        throw new OAuthRejected('GitHub user is outside the editor allowlist.');
    }

    $repo = $github(API . '/repos/' . $config['repository'], null, $token);
    $name = $repo['full_name'] ?? null;
    $permissions = $repo['permissions'] ?? [];
    if (
        !is_string($name) || strcasecmp($name, $config['repository']) !== 0
        || ($repo['private'] ?? true) !== false
        || ($permissions['push'] ?? false) !== true
        || ($permissions['maintain'] ?? true) !== false
        || ($permissions['admin'] ?? true) !== false
    ) {
        throw new OAuthRejected('Editor must have write access to the configured public repository.');
    }

    return $token;
}

function popup(string $origin, ?string $token, string $nonce): string
{
    $handshake = 'authorizing:github';
    $message = $token === null
        ? 'authorization:github:error:{"message":"GitHub authorization failed."}'
        : 'authorization:github:success:' . json_encode(['token' => $token, 'provider' => 'github'], JSON_THROW_ON_ERROR);
    $encode = fn (string $value) => json_encode($value, JSON_HEX_TAG | JSON_THROW_ON_ERROR);
    $jsOrigin = $encode($origin);
    $jsHandshake = $encode($handshake);
    $jsMessage = $encode($message);

    return <<<HTML
    <!doctype html>
    <html lang="ja">
    <meta charset="utf-8">
    <title>GitHub 認証 | CMS 技術試作</title>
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
