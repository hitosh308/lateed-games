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

function handle(string $route, string $private, string &$failure): void
{
    $config = productionConfig($private);
    if ($route === 'auth.php') {
        $failure = 'E_START_REQUEST';
        if (!Broker\startAllowed($config, $_GET, $_SERVER)) {
            throw new RuntimeException('Invalid authorization request.');
        }
        $failure = 'E_SESSION';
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

    $failure = 'E_CALLBACK_STATE_MISSING';
    if (!is_string($_GET['state'] ?? null)) {
        throw new RuntimeException('OAuth state missing.');
    }
    $failure = 'E_CALLBACK_SESSION_MISSING';
    if (!is_string($_COOKIE[COOKIE] ?? null)) {
        throw new RuntimeException('OAuth session missing.');
    }
    $failure = 'E_SESSION';
    openSession($private);
    $failure = 'E_CALLBACK_STATE_INVALID';
    $verifier = Broker\consumeState($_SESSION, $_GET, time());
    $failure = 'E_SESSION';
    if (!session_destroy()) {
        throw new RuntimeException('Session unavailable.');
    }
    setcookie(COOKIE, '', [
        'expires' => 1, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax',
    ]);

    $stage = Broker\ExchangeStage::Authorization;
    try {
        $token = Broker\exchange($config, $_GET, $verifier, __NAMESPACE__ . '\\githubRequest', $stage);
    } catch (Throwable) {
        $token = null;
    }

    $failure = 'E_CALLBACK_RESPONSE';
    $nonce = Broker\base64url(random_bytes(18));
    $page = diagnosticPopup($token, $stage, $nonce);
    header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; base-uri 'none'; frame-ancestors 'none'");
    header('Content-Type: text/html; charset=utf-8');
    echo $page;
}

function diagnosticPopup(?string $token, Broker\ExchangeStage $stage, string $nonce): string
{
    $github = match ($stage) {
        Broker\ExchangeStage::Authorization => 'GITHUB_NOT_AUTHORIZED',
        Broker\ExchangeStage::Token => 'GITHUB_UNCONFIRMED',
        default => 'GITHUB_AUTHORIZED',
    };
    $verification = $token === null ? $stage->value : 'VERIFICATION_OK';
    $origin = json_encode(ORIGIN, JSON_HEX_TAG | JSON_THROW_ON_ERROR);
    $message = json_encode(Broker\popupMessage($token, $stage), JSON_HEX_TAG | JSON_THROW_ON_ERROR);

    return <<<HTML
    <!doctype html>
    <html lang="ja">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>GitHub 認証 | LATEED GAMES</title>
    </head>
    <body>
      <p id="guidance">CMS 管理画面に戻って認証結果を確認してください。</p>
      <h1>認証診断</h1>
      <dl>
        <dt>GitHub 認可</dt><dd id="github">$github</dd>
        <dt>認証・権限検証</dt><dd id="verification">$verification</dd>
        <dt>元の CMS 画面 (opener)</dt><dd id="opener">OPENER_UNCHECKED</dd>
        <dt>ポップアップ間の handshake</dt><dd id="handshake">HANDSHAKE_NOT_STARTED</dd>
        <dt>認証結果の送信</dt><dd id="result">RESULT_NOT_SENT</dd>
      </dl>
      <script nonce="$nonce">
        (() => {
          const show = (id, code) => { document.getElementById(id).textContent = code; };
          const opener = window.opener;
          if (!opener || opener.closed) {
            show('opener', opener ? 'OPENER_CLOSED' : 'OPENER_MISSING');
            showRetryGuidance();
            return;
          }

          const origin = $origin;
          const handshake = 'authorizing:github';
          const deadline = Date.now() + 60000;
          let timer;
          let finished = false;
          let message = $message;

          function showRetryGuidance() {
            show('guidance', 'このタブを閉じ、元の CMS 管理画面を再読み込みしてから GitHub ログインをやり直してください。元の画面が閉じている場合は /admin/ を開き直してください。');
          }

          function finish(status) {
            finished = true;
            clearTimeout(timer);
            window.removeEventListener('message', receive);
            window.removeEventListener('focus', retry);
            window.removeEventListener('pageshow', restore);
            document.removeEventListener('visibilitychange', visible);
            show('handshake', status);
            if (status !== 'HANDSHAKE_CONFIRMED') {
              message = null;
              showRetryGuidance();
            }
          }

          function canContinue() {
            if (finished) return false;
            if (opener.closed || window.opener !== opener) {
              show('opener', opener.closed ? 'OPENER_CLOSED' : 'OPENER_MISSING');
              finish('HANDSHAKE_OPENER_LOST');
              return false;
            }
            // A suspended tab may receive an event before its pending timer runs.
            if (Date.now() >= deadline) {
              finish('HANDSHAKE_TIMEOUT');
              return false;
            }
            return true;
          }

          function receive(event) {
            if (event.source !== opener || event.origin !== origin || event.data !== handshake) return;
            if (!canContinue()) return;
            finish('HANDSHAKE_CONFIRMED');
            try {
              opener.postMessage(message, origin);
              show('result', 'RESULT_DISPATCHED');
            } catch {
              show('result', 'RESULT_SEND_FAILED');
              showRetryGuidance();
            } finally {
              message = null;
            }
          }

          function retry() {
            if (!canContinue()) return;
            clearTimeout(timer);
            try {
              opener.postMessage(handshake, origin);
            } catch {
              finish('HANDSHAKE_SEND_FAILED');
              return;
            }
            timer = setTimeout(retry, Math.min(1000, Math.max(0, deadline - Date.now())));
          }

          function visible() {
            if (document.visibilityState === 'visible') retry();
          }

          function restore(event) {
            if (event.persisted) retry();
          }

          show('opener', 'OPENER_PRESENT');
          window.addEventListener('message', receive);
          window.addEventListener('focus', retry);
          window.addEventListener('pageshow', restore);
          document.addEventListener('visibilitychange', visible);
          show('handshake', 'HANDSHAKE_WAITING');
          retry();
        })();
      </script>
    </body>
    </html>
    HTML;
}
