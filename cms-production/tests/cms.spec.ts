import { chromium, expect, test as base, webkit, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer } from 'node:https';
import { connect } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageCms } from '../package.mjs';
import { mockGitHub, rawPrefix, repository } from './github-api.ts';
import { isolatedPreview } from './preview.ts';
import { isolatedRelease, serveRelease } from './release-browser.ts';
import { parseFrontmatter } from 'astro/markdown';
import { faqSchema, gameSchema, gameShared, legalSchema, mediaSchema, postSchema, postShared, settingsSchema, trailerCatalogSchema } from '../../src/lib/content/schema.ts';

import { fixtureImage, fixtureImageBytes, fixtureMarkdown } from '../../tests/fixtures/isolated-media.ts';
import { cmsMedia } from './content-fixture.ts';

const origin = 'https://lateed-games.com';
const token = 'ghu_mock_web010a_owner';
const loginName = /GitHub/;
const startPath = '/cms-oauth/auth.php?provider=github&site_id=lateed-games.com&scope=public_repo';
const callbackPath = '/cms-oauth/callback.php';
const settings = { client_id: 'mock-only-id', client_secret: 'mock-only-secret', owner_id: 42, installation_id: 7, repository_id: 101 };
const testsDir = fileURLToPath(new URL('./', import.meta.url));

function forward(port: number, path: string, headers: Record<string, string>, method = 'GET') {
  return new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port, path, method, headers }, response => {
      const buffers: Buffer[] = [];
      response.on('data', (buffer: Buffer) => buffers.push(buffer));
      response.on('end', () => {
        const fields: Record<string, string> = {};
        for (const name of ['content-type', 'location', 'set-cookie', 'cache-control', 'content-security-policy', 'x-frame-options', 'referrer-policy', 'cross-origin-opener-policy']) {
          const value = response.headers[name];
          if (Array.isArray(value)) fields[name] = value.join('\n');
          if (typeof value === 'string') fields[name] = value;
        }
        resolve({ status: response.statusCode!, headers: fields, body: Buffer.concat(buffers) });
      });
    });
    request.on('error', reject);
    request.end();
  });
}

type MockBrowser = {
  page: Page;
  github: Awaited<ReturnType<typeof mockGitHub>>;
  serveFrom: (directory: string) => void;
};

const test = base.extend<{
  php: { port: number; credentials: string };
  cms: MockBrowser;
  denyGitHub: boolean;
  holdHandshakeEcho: boolean;
  preview: Awaited<ReturnType<typeof isolatedPreview>>;
}>({
  denyGitHub: [false, { option: true }],
  holdHandshakeEcho: [false, { option: true }],
  preview: async ({}, use, testInfo) => {
    testInfo.setTimeout(90_000);
    await use(await isolatedPreview(testInfo.outputPath('preview')));
  },
  cms: async ({ php, denyGitHub, holdHandshakeEcho }, use, testInfo) => {
    const key = testInfo.outputPath('localhost.key');
    const cert = testInfo.outputPath('localhost.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const github = await mockGitHub();
    let deployed: string | undefined;
    const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (request, response) => {
      const host = request.headers.host;
      const url = new URL(request.url ?? '/', 'https://' + host);
      try {
        if (host === 'lateed-games.com') {
          if (deployed && !url.pathname.startsWith('/admin/') && !url.pathname.startsWith('/cms-oauth/')) {
            await serveRelease(deployed, url.pathname, request, response);
            return;
          }
          const headers = Object.fromEntries(Object.entries(request.headers).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          ));
          const result = await forward(php.port, url.pathname + url.search, {
            ...headers, 'x-fixture-https': 'on',
          }, request.method);
          const body = url.pathname === callbackPath
            ? result.body.toString().replace(/(<script nonce="[^"]+">)/, `$1
                window.addEventListener('message', event => {
                  if (event.data !== 'authorizing:github') return;
                  document.documentElement.dataset.echoOrigin = String(event.origin === location.origin);
                  document.documentElement.dataset.echoSource = event.source === window.opener ? 'opener'
                    : event.source === window ? 'self' : event.source === null ? 'null' : 'other';
                  if (event.source !== window.opener || event.origin !== location.origin
                    || !${holdHandshakeEcho} || document.documentElement.dataset.acceptEcho === 'true') return;
                  event.stopImmediatePropagation();
                  document.documentElement.dataset.firstEchoDropped = 'true';
                }, true);
              `)
            : result.body;
          response.writeHead(result.status, result.headers).end(body);
        } else if (host === 'github.com' && url.pathname === '/login/oauth/authorize') {
          github.authorizedUrl = url;
          const callback = new URL(callbackPath, origin);
          callback.searchParams.set('state', url.searchParams.get('state')!);
          if (denyGitHub) {
            callback.searchParams.set('error', 'access_denied');
          } else {
            const challenge = url.searchParams.get('code_challenge')!;
            callback.searchParams.set('code', Buffer.from(challenge, 'base64url').toString('hex'));
          }
          response.writeHead(302, { Location: callback.toString() }).end();
        } else if (host === 'api.github.com') {
          const headers = {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Headers': 'authorization, content-type',
            'Content-Type': 'application/json',
          };
          if (request.method === 'OPTIONS') {
            return response.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH' }).end();
          }
          if (request.headers.authorization !== 'token ' + token) {
            return response.writeHead(403, headers).end('{}');
          }
          github.apiCalls.push(url.pathname);
          let result;
          if (request.method === 'GET') {
            result = github.read(url);
          } else {
            github.writes.push(request.method + ' ' + url.pathname);
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(chunk);
            const input = Buffer.concat(chunks).toString();
            result = github.write(request.method!, url, input);
          }
          const status = result && 'errorStatus' in result ? result.errorStatus ?? 200 : result === undefined ? 404 : 200;
          response.writeHead(status, headers).end(JSON.stringify(result ?? { message: 'Not Found' }));
        } else if (host === 'raw.githubusercontent.com' && url.pathname.startsWith(rawPrefix)) {
          const raw = github.raw(url.pathname.slice(rawPrefix.length));
          response.writeHead(raw === undefined ? 404 : 200, {
            'Access-Control-Allow-Origin': origin,
            'Content-Type': 'application/json',
          }).end(raw);
        } else {
          response.writeHead(404).end();
        }
      } catch {
        response.destroy();
      }
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const address = server.address() as { port: number };
    const hosts = ['lateed-games.com', 'github.com', 'api.github.com', 'raw.githubusercontent.com'];
    const proxy = createHttpServer((_request, response) => response.writeHead(403).end());
    try {
      // WebKit has no Chromium host-resolver flag. Tunnel its fixture domains to
      // the same HTTPS server without changing the browser's URL or origin.
      const launchWebKit = process.env.CMS_TEST_BROWSER === 'webkit';
      if (launchWebKit) {
        proxy.on('connect', (request, client, head) => {
          if (!hosts.some(host => request.url === host + ':443')) return client.destroy();
          const upstream = connect(address.port, '127.0.0.1', () => {
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) upstream.write(head);
            upstream.pipe(client).pipe(upstream);
          });
          upstream.on('error', () => client.destroy());
          upstream.on('close', () => client.destroy());
          client.on('error', () => upstream.destroy());
          client.on('close', () => upstream.destroy());
        });
        await once(proxy.listen(0, '127.0.0.1'), 'listening');
      }
      const browser = launchWebKit ? await webkit.launch({
        proxy: { server: 'http://127.0.0.1:' + (proxy.address() as { port: number }).port },
      }) : await chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        args: ['--no-proxy-server', '--host-resolver-rules=' + [
          ...hosts.map(host => 'MAP ' + host + ' 127.0.0.1:' + address.port), 'MAP * ~NOTFOUND',
        ].join(',')],
      });
      try {
        const context = await browser.newContext({ ignoreHTTPSErrors: true });
        await use({ page: await context.newPage(), github, serveFrom: directory => { deployed = directory; } });
      } finally {
        await browser.close();
      }
    } finally {
      if (proxy.listening) {
        const proxyClosed = once(proxy, 'close');
        proxy.close();
        await proxyClosed;
      }
      const closed = once(server, 'close');
      server.close();
      await closed;
    }
  },
  php: async ({}, use, testInfo) => {
    const staging = testInfo.outputPath('package');
    const root = join(staging, 'www/lateed-games');
    const privateDir = join(staging, 'lateed-games-private');
    await mkdir(staging, { recursive: true });
    await stageCms(join(staging, 'cms'));
    await mkdir(join(staging, 'www'));
    await rename(join(staging, 'cms/webroot'), root);
    await rename(join(staging, 'cms/lateed-games-private'), privateDir);
    const credentials = join(privateDir, 'oauth.json');
    await writeFile(credentials, JSON.stringify(settings), { mode: 0o600 });
    await copyFile(join(testsDir, 'github.mock.php'), join(privateDir, 'github.php'));

    const server = spawn(process.env.CMS_PHP_EXECUTABLE || 'php', [
      '-S', '127.0.0.1:0', '-t', root, join(testsDir, 'router.php'),
    ]);
    const ready = new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', code => reject(new Error('PHP stopped before startup with code ' + code)));
      server.stderr.on('data', (chunk: Buffer) => {
        const match = /Development Server \(http:\/\/127\.0\.0\.1:(\d+)\) started/.exec(chunk.toString());
        if (match) resolve(Number(match[1]));
      });
    });
    try {
      await use({ port: await ready, credentials });
    } finally {
      if (server.pid && server.exitCode === null) {
        const closed = once(server, 'close');
        server.kill();
        await closed;
      }
    }
  },
});

test('packaged CMS completes the PHP GitHub App login without persisting a token', async ({ cms: { page, github } }) => {
  const admin = await page.goto(origin + '/admin/');
  expect(admin?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(admin?.headers()['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
  const login = page.getByRole('button', { name: loginName });
  await expect(login).toBeVisible();
  await page.evaluate(() => {
    const open = window.open.bind(window);
    let authWindow: Window | null;
    window.open = (...args) => {
      authWindow = open(...args);
      return authWindow;
    };
    window.addEventListener('message', event => {
      if (event.data === 'authorizing:github') {
        document.documentElement.dataset.handshakeOrigin = String(event.origin === location.origin);
        document.documentElement.dataset.handshakeSource = String(event.source === authWindow);
      }
    });
  });
  const popupEvent = page.waitForEvent('popup');
  await login.click();
  const popup = await popupEvent;
  try {
    await expect(page.getByRole('link', { name: '作品（日英）', exact: true })).toBeVisible();
  } catch (error) {
    const opener = await page.locator('html').evaluate(node => ({
      origin: node.dataset.handshakeOrigin ?? 'not received',
      source: node.dataset.handshakeSource ?? 'not received',
    }));
    const callback = await popup.evaluate(() => ({
      codes: ['github', 'verification', 'opener', 'handshake', 'result'].map(
        id => document.getElementById(id)?.textContent ?? 'unavailable',
      ),
      origin: document.documentElement.dataset.echoOrigin ?? 'not received',
      source: document.documentElement.dataset.echoSource ?? 'not received',
    })).catch(() => 'closed');
    throw new Error(JSON.stringify({ opener, callback }), { cause: error });
  }
  expect(github.apiCalls).toContain('/user');
  expect(github.authorizedUrl?.searchParams.get('code_challenge_method')).toBe('S256');
  expect(github.authorizedUrl?.searchParams.has('scope')).toBe(false);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(token);
  expect((await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-LateedCmsOAuth')).toBeUndefined();
  await page.reload();
  await expect(login).toBeVisible();
});

test.describe('lost handshake echo', () => {
  test.use({ holdHandshakeEcho: true });

  test('packaged CMS completes login when the first handshake echo is lost', async ({ cms: { page, github } }) => {
    const start = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1_000));
    await page.goto(origin + '/admin/');
    const popupEvent = page.waitForEvent('popup');
    await page.getByRole('button', { name: loginName }).click();
    const popup = await popupEvent;
    await expect(popup.locator('html')).toHaveAttribute('data-first-echo-dropped', 'true');
    await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');
    await page.evaluate(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: location.origin, source: window, data: 'authorization:github:success:{"token":"wrong-source"}',
      }));
    });
    await expect(page.getByRole('button', { name: loginName })).toBeVisible();
    expect(github.apiCalls).toEqual([]);
    await popup.evaluate(() => { document.documentElement.dataset.acceptEcho = 'true'; });
    await page.clock.resume();
    await expect(page.getByRole('link', { name: '作品（日英）', exact: true })).toBeVisible();
    expect(github.apiCalls.filter(path => path === '/user')).toHaveLength(1);
  });
});

for (const restoreEvent of ['visibilitychange', 'focus', 'pageshow'] as const) {
  test(`the callback retries on ${restoreEvent} and ignores duplicate echoes`, async ({ cms: { page } }) => {
    const start = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1_000));
    await page.goto(origin + '/admin/');
    const popupEvent = page.waitForEvent('popup');
    await page.evaluate(path => {
      const popup = window.open(path, '_blank');
      let requests = 0;
      let results = 0;
      window.addEventListener('message', event => {
        if (event.origin !== location.origin || event.source !== popup) return;
        if (event.data === 'authorizing:github') {
          document.documentElement.dataset.requests = String(++requests);
          if (requests < 2) return;
          popup?.postMessage(event.data, location.origin);
          popup?.postMessage(event.data, location.origin);
        }
        if (typeof event.data === 'string' && event.data.startsWith('authorization:github:success:')) {
          document.documentElement.dataset.results = String(++results);
        }
        if (event.data === 'fixture:drain') document.documentElement.dataset.drained = 'true';
      });
    }, startPath);
    const popup = await popupEvent;
    await expect(page.locator('html')).toHaveAttribute('data-requests', '1');
    await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');

    await popup.evaluate(event => {
      if (event === 'visibilitychange') {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new Event(event));
      } else if (event === 'pageshow') {
        window.dispatchEvent(new PageTransitionEvent(event, { persisted: true }));
      } else {
        window.dispatchEvent(new Event(event));
      }
    }, restoreEvent);
    await expect(popup.locator('#result')).toHaveText('RESULT_DISPATCHED');
    await popup.evaluate(() => window.opener.postMessage('fixture:drain', location.origin));
    await expect(page.locator('html')).toHaveAttribute('data-drained', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-requests', '2');
    await expect(page.locator('html')).toHaveAttribute('data-results', '1');
  });
}

test.describe('denied authorization', () => {
  test.use({ denyGitHub: true });

  test('returns to the signed-out CMS', async ({ cms: { page, github } }) => {
    await page.goto(origin + '/admin/');
    const login = page.getByRole('button', { name: loginName });
    await login.click();
    await expect(page.getByText('GitHub authorization failed. E_GITHUB_AUTHORIZATION')).toBeVisible();
    await expect(login).toBeVisible();
    expect(github.apiCalls).toEqual([]);
  });
});

for (const invalidField of ['origin', 'source', 'data'] as const) {
  test(`the callback rejects a handshake with invalid ${invalidField} and sends after a valid reply`, async ({ cms: { page } }) => {
    await page.goto(origin + '/admin/');
    const popupEvent = page.waitForEvent('popup');
    await page.evaluate(path => {
      const popup = window.open(path, '_blank');
      window.addEventListener('message', event => {
        if (event.origin !== location.origin || event.source !== popup) return;
        if (event.data === 'fixture:reply-to-handshake') {
          popup?.postMessage('authorizing:github', location.origin);
        }
        if (typeof event.data === 'string' && event.data.startsWith('authorization:github:success:')) {
          document.documentElement.dataset.authorizationResult = 'received';
        }
      });
    }, startPath);
    const popup = await popupEvent;
    await expect(popup.locator('#github')).toHaveText('GITHUB_AUTHORIZED');
    await expect(popup.locator('#verification')).toHaveText('VERIFICATION_OK');
    await expect(popup.locator('#opener')).toHaveText('OPENER_PRESENT');
    await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_WAITING');

    // Exercise one guard at a time while keeping the other message fields valid.
    await popup.evaluate(field => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: field === 'origin' ? 'https://unexpected.example.invalid' : location.origin,
        source: field === 'source' ? window : window.opener,
        data: field === 'data' ? 'unexpected' : 'authorizing:github',
      }));
    }, invalidField);
    await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_WAITING');
    await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');
    await expect(page.locator('html')).not.toHaveAttribute('data-authorization-result');

    await popup.evaluate(() => {
      window.opener.postMessage('fixture:reply-to-handshake', location.origin);
    });
    await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_CONFIRMED');
    await expect(popup.locator('#result')).toHaveText('RESULT_DISPATCHED');
    await expect(page.locator('html')).toHaveAttribute('data-authorization-result', 'received');
    await expect(popup.locator('body')).not.toContainText(token);
  });
}

test('the callback reports a handshake timeout without sending a result', async ({ cms: { page, github } }) => {
  await page.clock.install();
  await page.goto(origin + '/admin/');
  const popupEvent = page.waitForEvent('popup');
  await page.evaluate(path => { window.open(path, '_blank'); }, startPath);
  const popup = await popupEvent;
  await expect(popup.locator('#opener')).toHaveText('OPENER_PRESENT');
  await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_WAITING');
  await page.clock.fastForward(61_000);
  await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_TIMEOUT');
  await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');
  await expect(popup.locator('#guidance')).toContainText('GitHub ログインをやり直してください');

  await popup.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new MessageEvent('message', {
      origin: location.origin, source: window.opener, data: 'authorizing:github',
    }));
  });
  await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_TIMEOUT');
  await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');
  expect(github.apiCalls).toEqual([]);
});

test('the callback stops retrying when the opener closes', async ({ cms: { page } }) => {
  await page.goto(origin + '/admin/');
  const popupEvent = page.waitForEvent('popup');
  await page.evaluate(path => { window.open(path, '_blank'); }, startPath);
  const popup = await popupEvent;
  await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_WAITING');
  await page.close();
  await expect(popup.locator('#opener')).toHaveText('OPENER_CLOSED');
  await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_OPENER_LOST');
  await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');
  await expect(popup.locator('#guidance')).toContainText('GitHub ログインをやり直してください');
});

test('the callback shows a missing opener even when authorization succeeds', async ({ cms: { page, github } }) => {
  await page.goto(origin + '/admin/');
  const popupEvent = page.context().waitForEvent('page');
  await page.evaluate(path => { window.open(path, '_blank', 'noopener'); }, startPath);
  const popup = await popupEvent;
  await expect(popup.locator('#opener')).toHaveText('OPENER_MISSING');
  await expect(popup.locator('#handshake')).toHaveText('HANDSHAKE_NOT_STARTED');
  await expect(popup.locator('#result')).toHaveText('RESULT_NOT_SENT');
  await expect(popup.locator('#guidance')).toContainText('GitHub ログインをやり直してください');
  await expect(popup.locator('#github')).toHaveText('GITHUB_AUTHORIZED');
  await expect(popup.locator('#verification')).toHaveText('VERIFICATION_OK');
  await expect(page.getByRole('button', { name: loginName })).toBeVisible();
  expect(github.apiCalls).toEqual([]);
});

test('the packaged PHP endpoints enforce TLS, request context, private config and single-use state', async ({ php }) => {
  const sameOrigin = {
    host: 'lateed-games.com',
    'x-fixture-https': 'on',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };
  expect((await forward(php.port, startPath, { ...sameOrigin, 'x-fixture-https': 'off' })).status).toBe(403);
  expect((await forward(php.port, startPath, { ...sameOrigin, host: 'other.invalid' })).status).toBe(403);
  expect((await forward(php.port, startPath, { ...sameOrigin, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  expect((await forward(php.port, startPath, sameOrigin, 'POST')).status).toBe(403);
  const noState = await forward(php.port, callbackPath, sameOrigin);
  expect(noState.status).toBe(403);
  expect(noState.body.toString()).toBe('Request denied.\nE_CALLBACK_STATE_MISSING\n');
  await chmod(php.credentials, 0o644);
  expect((await forward(php.port, startPath, sameOrigin)).status).toBe(403);
  await chmod(php.credentials, 0o600);

  for (const path of ['/oauth.json', '/cms-oauth/oauth.json', '/cms-oauth/http.php', '/lateed-games-private/oauth.json']) {
    const response = await forward(php.port, path, sameOrigin);
    expect(response.status).toBe(404);
    expect(response.body.toString()).not.toContain(settings.client_secret);
  }

  const start = await forward(php.port, startPath, sameOrigin);
  expect(start.status).toBe(302);
  expect(start.headers['cache-control']).toBe('no-store');
  const setCookie = start.headers['set-cookie'];
  expect(setCookie).toMatch(/^__Host-LateedCmsOAuth=.+; path=\/; secure; HttpOnly; SameSite=Lax$/i);
  const cookie = setCookie.split(';')[0];
  const state = new URL(start.headers.location).searchParams.get('state');
  const callback = callbackPath + '?error=access_denied&state=' + state;
  const noSession = await forward(php.port, callback, sameOrigin);
  expect(noSession.status).toBe(403);
  expect(noSession.body.toString()).toBe('Request denied.\nE_CALLBACK_SESSION_MISSING\n');
  const mismatch = await forward(php.port, callbackPath + '?state=wrong', { ...sameOrigin, cookie });
  expect(mismatch.status).toBe(403);
  expect(mismatch.body.toString()).toBe('Request denied.\nE_CALLBACK_STATE_INVALID\n');
  const valid = await forward(php.port, callback, { ...sameOrigin, cookie });
  expect(valid.status).toBe(200);
  expect(valid.headers['content-security-policy']).toMatch(/script-src 'nonce-[\w-]+'/);
  expect(valid.headers['referrer-policy']).toBe('no-referrer');
  expect(valid.body.toString()).toContain('GITHUB_NOT_AUTHORIZED');
  expect(valid.body.toString()).toContain('E_GITHUB_AUTHORIZATION');
  for (const value of [state!, cookie, token, settings.client_secret, 'access_denied']) {
    expect(valid.body.toString()).not.toContain(value);
  }

  const replay = await forward(php.port, callback, { ...sameOrigin, cookie });
  expect(replay.status).toBe(403);
  expect(replay.body.toString()).toBe('Request denied.\nE_CALLBACK_STATE_INVALID\n');

  await writeFile(php.credentials, JSON.stringify({ ...settings, owner_id: 43 }));
  const retry = await forward(php.port, startPath, sameOrigin);
  const authorization = new URL(retry.headers.location);
  const query = new URLSearchParams({
    state: authorization.searchParams.get('state')!,
    code: Buffer.from(authorization.searchParams.get('code_challenge')!, 'base64url').toString('hex'),
  });
  const wrongUser = await forward(php.port, callbackPath + '?' + query, {
    ...sameOrigin, cookie: retry.headers['set-cookie'].split(';')[0],
  });
  expect(wrongUser.status).toBe(200);
  const body = wrongUser.body.toString();
  expect(body).toContain('GITHUB_AUTHORIZED');
  expect(body).toContain('E_USER_CHECK');
  expect(body).toContain('authorization:github:error:');
  expect(body).not.toContain(token);
  expect(body).not.toContain('GitHub user is unauthorized.');
});

async function signIn(page: Page) {
  await page.goto(origin + '/admin/');
  await page.getByRole('button', { name: loginName }).click();
  await expect(page.getByTestId('games')).toBeVisible();
}

async function capture(page: Page, name: string) {
  const directory = process.env.CMS_SCREENSHOT_DIR;
  if (directory) await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled' });
}

async function save(page: Page, github: MockBrowser['github'], collection: string, slug: string) {
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const branch = `cms/${collection}/${slug}`;
  await expect.poll(() => github.pulls.find(pull => pull.head.ref === branch)?.labels).toEqual([
    { name: 'decap-cms/draft' },
  ]).catch(async error => {
    throw new Error(`${error.message}\nGitHub requests: ${github.apiCalls.join(', ')}\n${await page.locator('body').innerText()}`);
  });
  const pull = github.pulls.find(pull => pull.head.ref === branch)!;
  expect(pull.base.ref).toBe('main');
  expect(github.writes.every(write => !write.includes('/merge') && !write.includes('/git/refs/heads/main'))).toBe(true);
  return pull;
}

test('creates bilingual news and moves its PR to review', async ({ cms: { page, github }, preview }) => {
  await signIn(page);
  await capture(page, '01-collections');
  await page.getByTestId('posts').click();
  await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
  await page.getByLabel(/URL スラッグ/).first().fill('isolated-news');
  await page.getByLabel(/^公開日（/).first().fill('2026-01-01');
  await page.getByLabel(/^タイトル/).first().fill('日本語のお知らせ');
  await page.getByLabel(/^概要/).first().fill('日本語の概要');
  await page.getByLabel(/^SEO タイトル/).first().fill('日本語のお知らせ');
  await page.getByLabel(/^SEO 説明/).first().fill('日本語の検索用説明');
  await page.getByLabel(/^本文（/).first().fill('## お知らせ\n\n本文です。');
  await page.getByLabel(/^タイトル/).last().fill('English news');
  await page.getByLabel(/^概要/).last().fill('English summary');
  await page.getByLabel(/^SEO タイトル/).last().fill('English news');
  await page.getByLabel(/^SEO 説明/).last().fill('English search description');
  await page.getByLabel(/^本文（/).last().fill('## News\n\nThe article body.');
  await page.getByRole('combobox', { name: /^公開候補/ }).first().click();
  await page.getByRole('option', { name: 'ready', exact: true }).click();
  await page.getByLabel(/^Web 承認番号/).first().fill('ISOLATED-APPROVAL');
  await page.getByRole('combobox', { name: /^種別/ }).first().click();
  await page.getByRole('option', { name: 'update', exact: true }).click();
  await page.getByLabel(/^更新日（/).first().fill('2026-01-02');
  await page.getByRole('combobox', { name: /^記事画像/ }).first().fill('fixture-concept');
  await page.getByRole('option', { name: /fixture-concept/ }).and(page.locator(':not(option)')).click();
  await page.getByLabel(/^重要告知/).first().click();
  await page.getByLabel(/^この言語の公開承認/).first().click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '重要告知には日英両方の掲載承認が必要です' })).toBeVisible();
  expect(github.writes).toEqual([]);
  await page.getByLabel(/^この言語の公開承認/).last().click();
  await capture(page, '02-bilingual-news');

  const pull = await save(page, github, 'posts', 'isolated-news');
  const paths = ['en', 'ja'].map(lang => `src/content/posts/${lang}/isolated-news.md`);
  expect(github.files(pull.head.sha)).toEqual(paths);
  const [en, ja] = paths.map(path => {
    const raw = github.raw(path, pull.head.sha)!;
    expect(raw).toMatch(/publishDate: "2026-01-01"/);
    return postSchema.parse(parseFrontmatter(raw).frontmatter);
  });
  expect(en).toMatchObject({
    title: 'English news', important: true, localeReady: true, publication: 'ready',
    type: 'update', updatedDate: '2026-01-02', featuredImage: 'fixture-concept',
  });
  expect(ja!.title).toBe('日本語のお知らせ');
  expect(postShared.strip().parse(en)).toEqual(postShared.strip().parse(ja));

  await expect(page.getByRole('button', { name: /ステータス.*下書き/ })).toBeVisible();
  const previous = pull.head.sha;
  await page.getByLabel(/^本文（/).first().fill('## お知らせ\n\n更新した本文です。');
  await page.getByLabel(/^本文（/).last().fill('## News\n\nThe updated article body.');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => pull.head.sha).not.toBe(previous).catch(async error => {
    throw new Error(`${error.message}\nGitHub requests: ${github.apiCalls.join(', ')}\n${await page.locator('body').innerText()}`);
  });
  expect(github.pulls).toHaveLength(1);
  expect(github.files(pull.head.sha)).toEqual(paths);

  await page.getByRole('button', { name: /ステータス|状態/ }).click();
  await page.getByText('レビュー中', { exact: true }).click();
  await expect.poll(() => pull.labels).toEqual([{ name: 'decap-cms/pending_review' }]);
  await page.getByRole('link', { name: /ニュース.*エントリを作成中/ }).click();
  await page.getByRole('link', { name: 'ワークフロー' }).click();
  await expect(page.getByText('日本語のお知らせ')).toBeVisible();
  await capture(page, '03-editorial-workflow');

  await preview.apply(github, pull.head.sha);
  await preview.build();
  expect(await preview.page('ja/news/isolated-news')).toContain('日本語のお知らせ');
  const article = await preview.page('en/news/isolated-news');
  expect(article).toContain('The updated article body.');
  expect(article).toContain('/media/fixture-concept.png');
  expect(article).toContain('2026-01-02');
});

async function fillLocalized(page: Page, index: number, title: string) {
  await page.getByLabel(/^タイトル/).nth(index).fill(title);
  await page.getByLabel(/^SEO タイトル/).nth(index).fill(title);
  await page.getByLabel(/^SEO 説明/).nth(index).fill(title);
  await page.getByLabel(/^本文（/).nth(index).fill(`## ${title}\n\n${title}`);
}

test('WEB-018 inserts approved figures and registered links from CMS to both static layouts', async ({
  cms: { page, github, serveFrom }, preview,
}) => {
  const slug = 'isolated-body-media';
  const jaUrl = 'https://example.invalid/media/feature?lang=ja&source=news#details';
  const enUrl = 'https://store.steampowered.com/news/app/123/view/456';

  await signIn(page);
  await page.getByTestId('posts').click();
  await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
  await page.getByLabel(/URL スラッグ/).first().fill(slug);
  await fillLocalized(page, 0, '本文画像と外部リンク');
  await fillLocalized(page, 1, 'Article images and external links');
  await page.getByLabel(/^概要/).first().fill('検証用の記事です。');
  await page.getByLabel(/^概要/).last().fill('Static preview of an isolated article.');
  const body = page.getByLabel(/^本文（/);
  const saveButton = page.getByRole('button', { name: '保存', exact: true });

  for (const [markdown, error] of [
    ['![](news-image:unapproved)', '承認済み素材が見つかりません'],
    ['![Outside](https://example.invalid/image.png)', '承認済み素材を段落間に挿入'],
    ['<img src="https://example.invalid/image.png">', '本文に HTML は使用できません'],
    ['[Unregistered](https://example.invalid/other)', '承認済み外部リンク'],
    ['[Unsafe](javascript:alert%281%29)', '承認済み外部リンク'],
  ]) {
    await body.first().fill(markdown);
    await saveButton.click();
    const alert = page.getByRole('alert').filter({ hasText: error });
    await expect(alert).toBeVisible();
    expect(github.writes).toEqual([]);
    await alert.locator('..').getByRole('button').click();
  }

  const addLink = page.locator('[id^="externalLinks-field-"]').getByRole('button', { name: /add|追加/i });
  await expect(addLink).toHaveCount(2);
  await addLink.first().click();
  await page.getByLabel(/^外部 URL/).first().fill('https://user@example.invalid/');
  await page.getByLabel(/^リンクの Web 承認番号/).first().fill('ISOLATED-JA-LINK');
  await body.first().fill('## 検証用のお知らせ');
  await saveButton.click();
  const unsafeUrl = page.getByRole('alert').filter({ hasText: '安全な HTTPS URL' });
  await expect(unsafeUrl).toBeVisible();
  await unsafeUrl.locator('..').getByRole('button').click();
  expect(github.writes).toEqual([]);
  const japaneseLink = page.getByLabel(/^外部 URL/).first();
  await japaneseLink.press('ControlOrMeta+a');
  await japaneseLink.press('Backspace');
  await expect(japaneseLink).toBeEmpty();
  await japaneseLink.fill(jaUrl);
  await addLink.last().click();
  await page.getByLabel(/^外部 URL/).last().fill(enUrl);
  await page.getByLabel(/^リンクの Web 承認番号/).last().fill('ISOLATED-EN-LINK');

  for (const [index, title, intro, outro, url] of [
    [0, '検証用のお知らせ', '画像の前にある段落です。', '承認済みの紹介記事', jaUrl],
    [1, 'Isolated news preview', 'This paragraph comes before the images.', 'Approved Steam news', enUrl],
  ] as const) {
    const introMarkdown = `## ${title}\n\n${intro}`;
    const end = `[${outro}](<${url}>)`;
    const textbox = body.nth(index);
    await textbox.fill(`${introMarkdown}\n\n${end}`);
    await textbox.evaluate((node, caret) => (node as HTMLTextAreaElement).setSelectionRange(caret, caret), introMarkdown.length + 2);
    const picker = page.getByLabel('本文に挿入する承認済み画像', { exact: true }).nth(index);
    const insert = page.getByRole('button', { name: 'カーソル位置に挿入' }).nth(index);
    const list = page.getByRole('list', { name: '本文画像の掲載順' }).nth(index);
    await picker.selectOption('fixture-concept');
    await insert.click();
    await expect(textbox).toHaveValue(/news-image:fixture-concept/);
    await picker.selectOption('fixture-hero');
    await insert.click();
    await expect(textbox).toHaveValue(/news-image:fixture-concept[\s\S]+news-image:fixture-hero/);
    await list.getByRole('button', { name: '2枚目を上へ' }).click();
    await expect(textbox).toHaveValue(/news-image:fixture-hero[\s\S]+news-image:fixture-concept/);
    await list.getByRole('button', { name: '2枚目を取り外す' }).click();
    await expect(textbox).not.toHaveValue(/news-image:fixture-concept/);
    await textbox.evaluate((node, link) => {
      const field = node as HTMLTextAreaElement;
      const at = field.value.indexOf(link);
      field.setSelectionRange(at, at);
    }, end);
    await picker.selectOption('fixture-concept');
    await insert.click();
    await expect(textbox).toHaveValue(new RegExp(`${intro}[\\s\\S]+news-image:fixture-hero[\\s\\S]+news-image:fixture-concept`));
  }

  await page.getByLabel(/^この言語の公開承認/).first().click();
  await page.getByLabel(/^この言語の公開承認/).last().click();
  await expect(page.getByLabel(/^外部 URL/).first()).toHaveValue(jaUrl);
  await expect(page.getByLabel(/^外部 URL/).last()).toHaveValue(enUrl);
  await body.first().scrollIntoViewIfNeeded();
  await capture(page, 'web018-cms-news');
  const pull = await save(page, github, 'posts', slug);
  expect(github.files(pull.head.sha)).toEqual(['en', 'ja'].map(lang => `src/content/posts/${lang}/${slug}.md`));
  await preview.apply(github, pull.head.sha);
  await preview.build();
  serveFrom(join(preview.directory, 'dist'));

  for (const [lang, url] of [['ja', jaUrl], ['en', enUrl]] as const) {
    for (const [viewport, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${origin}/${lang}/news/${slug}/`);
      const article = page.locator('.news-body');
      const figures = article.locator('figure.news-body-image');
      await expect(figures).toHaveCount(2);
      for (const [position, id] of ['fixture-hero', 'fixture-concept'].entries()) {
        const figure = figures.nth(position);
        const image = figure.locator('img');
        await expect(image).toHaveAttribute('src', `/media/${id}.png`);
        await expect(image).toHaveAttribute('alt', lang === 'ja' ? `${id} の代替テキスト` : `${id} alternative text`);
        await expect(figure.locator('figcaption')).toContainText(lang === 'ja' ? `${id} のキャプション` : `${id} caption`);
        await expect(figure.locator('strong')).toContainText(lang === 'ja' ? '開発イメージ' : 'Development concept');
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(320);
      }
      await expect(article.locator('a')).toHaveAttribute('href', url);
      await expect(article.locator('p').first()).toContainText(lang === 'ja' ? '画像の前' : 'before the images');
      await expect(article.locator('p').last().locator('a')).toHaveAttribute('href', url);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const screenshots = process.env.CMS_SCREENSHOT_DIR;
      if (screenshots) await page.screenshot({
        path: join(screenshots, `web018-${lang}-${viewport}.png`), fullPage: true, animations: 'disabled',
      });
    }
  }

  const path = `src/content/posts/ja/${slug}.md`;
  const { frontmatter } = parseFrontmatter(github.raw(path, pull.head.sha)!);
  for (const [malformed, message] of [
    [`[英語版だけで承認された URL](<${enUrl}>)`, 'Markdown link is outside the URL allowlist'],
    ['![](news-image:unapproved)', '承認済み素材が見つかりません'],
  ]) {
    await preview.seed({ [path]: fixtureMarkdown({ data: frontmatter, body: malformed }) });
    await expect(preview.build()).rejects.toThrow(message);
  }
});

test('rejects invalid and duplicate slugs and preserves unedited game fields', async ({ cms: { page, github }, preview }) => {
  await signIn(page);
  await page.getByRole('link', { name: /作品.*エントリを作成/ }).click();
  await page.getByLabel(/URL スラッグ/).first().fill('Invalid slug');
  for (const [index, title] of ['作品の日本語', 'English game'].entries()) {
    await fillLocalized(page, index, title);
    await page.getByLabel(/^ジャンル/).nth(index).fill('RPG');
    await page.getByLabel(/^概要/).nth(index).fill(title);
  }
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText(/URL スラッグは英小文字/)).toBeVisible();
  expect(github.writes).toEqual([]);
  await page.getByLabel(/URL スラッグ/).first().fill('fixture-existing-game');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'An entry already exists' })).toContainText('fixture-existing-game.md');
  expect(github.writes).toEqual([]);
  expect(github.pulls).toHaveLength(0);

  await page.getByLabel(/URL スラッグ/).first().fill('isolated-game');
  const created = await save(page, github, 'games', 'isolated-game');
  const record = (lang: string, slug: string, sha: string) =>
    gameSchema.parse(parseFrontmatter(github.raw(`src/content/games/${lang}/${slug}.md`, sha)!).frontmatter);
  expect(record('en', 'isolated-game', created.head.sha).title).toBe('English game');

  await page.getByRole('link', { name: /作品.*エントリを作成中/ }).click();
  await page.getByRole('link', { name: /テスト作品/ }).click();
  await expect(page.getByLabel(/URL スラッグ/).first()).toHaveValue('fixture-existing-game');
  await expect(page.getByLabel(/URL スラッグ/).first()).not.toBeEditable();
  await expect(page.getByRole('button', { name: /削除|公開する/ })).toHaveCount(0);
  await page.getByLabel('表示順 (必須)', { exact: true }).first().fill('12');
  await page.getByLabel(/^タイトル/).last().fill('English game revised');

  const selector = page.getByRole('combobox', { name: /メイン画像/ }).first();
  await selector.fill('unapproved-id');
  await expect(page.getByRole('option', { name: /unapproved-id/ })).toHaveCount(0);
  await selector.fill('fixture-concept');
  await page.getByRole('option', { name: /fixture-concept/ }).click();
  const gallery = page.getByRole('combobox', { name: /ギャラリー/ }).first();
  for (const id of ['fixture-concept', 'fixture-hero']) {
    await gallery.fill(id);
    await page.getByRole('option', { name: new RegExp(id) }).click();
  }
  const rawRegistry = 'https://raw.githubusercontent.com' + rawPrefix + 'src/content/media/registry.json';
  const registry = mediaSchema.parse(JSON.parse(github.raw('src/content/media/registry.json')!));
  registry.items.find(({ id }) => id === 'fixture-concept')!.webApproved = false;
  await page.route(rawRegistry, route => route.fulfill({
    json: registry, headers: { 'Access-Control-Allow-Origin': origin },
  }));
  const writes = github.writes.length;
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText(/承認済み素材が見つかりません.*fixture-concept/)).toBeVisible();
  expect(github.writes).toHaveLength(writes);
  await page.unroute(rawRegistry);
  const updated = await save(page, github, 'games', 'fixture-existing-game');
  expect(github.files(updated.head.sha)).toEqual(['en', 'ja'].map(lang => `src/content/games/${lang}/fixture-existing-game.md`));
  const ja = record('ja', 'fixture-existing-game', updated.head.sha);
  const en = record('en', 'fixture-existing-game', updated.head.sha);
  expect(gameShared.strip().parse(ja)).toEqual(gameShared.strip().parse(en));
  expect(ja.sortOrder).toBe(12);
  expect(ja.heroAsset).toBe('fixture-concept');
  expect(en.title).toBe('English game revised');
  for (const lang of ['ja', 'en']) {
    const path = `src/content/games/${lang}/fixture-existing-game.md`;
    const original = parseFrontmatter(github.raw(path)!);
    const saved = parseFrontmatter(github.raw(path, updated.head.sha)!);
    expect(saved.content).toBe(original.content);
    expect(saved.frontmatter).toEqual({
      ...original.frontmatter, sortOrder: 12, heroAsset: 'fixture-concept', gallery: ['fixture-concept', 'fixture-hero'],
      ...(lang === 'en' && { title: 'English game revised' }),
    });
  }

  await preview.apply(github, created.head.sha, updated.head.sha);
  await preview.build();
  const detail = await preview.page('en/games/fixture-existing-game');
  expect(detail).toContain('English game revised');
  expect([...detail.matchAll(/<a href="([^"]+)" data-gallery-image/g)].map(match => match[1])).toEqual([
    '/media/fixture-concept.png', '/media/fixture-hero.png',
  ]);
  expect(await preview.page('ja/games/isolated-game')).toContain('作品の日本語');
});

test('saves a contact-only edit from main without writing media', async ({ cms: { page, github }, preview }) => {
  const path = 'src/content/settings/site.json';
  const initial = settingsSchema.parse(JSON.parse(github.raw(path)!));
  await signIn(page);
  await page.getByTestId('settings').click();
  await page.locator('a[href="#/collections/settings/entries/site"]').click();
  const email = page.getByLabel(/^メールアドレス/);
  expect(initial.contact.state).toBe('available');
  await expect(email).toHaveValue(initial.contact.state === 'available' ? initial.contact.email : '');
  await email.fill('contact@example.invalid');

  const pull = await save(page, github, 'settings', 'site');
  expect(github.files(pull.head.sha)).toEqual([path]);
  expect(JSON.parse(github.raw(path, pull.head.sha)!)).toEqual({
    ...initial,
    contact: { ...initial.contact, email: 'contact@example.invalid' },
  });

  await preview.apply(github, pull.head.sha);
  await preview.build();
  expect(await preview.page('ja/support')).toContain('mailto:contact@example.invalid');
});

test('rejects saving over unapproved media on an existing workflow branch', async ({ cms: { page, github } }) => {
  await signIn(page);
  await page.getByTestId('settings').click();
  await page.locator('a[href="#/collections/settings/entries/site"]').click();
  const email = page.getByLabel(/^メールアドレス/);
  await email.fill('first@example.invalid');
  const pull = await save(page, github, 'settings', 'site');
  await expect(page.getByRole('button', { name: /ステータス.*下書き/ })).toBeVisible();

  // Simulate an out-of-band binary change after the editor has already opened.
  const mediaPath = 'public/media/isolated-unapproved.png';
  const png = (await cmsMedia())['public/media/brand-logo-ivory.png']!;
  github.addFileToDraft(pull, mediaPath, png);
  const head = pull.head.sha;
  const writes = github.writes.length;
  await email.fill('second@example.invalid');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '素材の変更・削除は Git PR で行ってください。' })).toBeVisible();
  expect(github.writes.slice(writes)).toEqual(['POST ' + repository + '/git/blobs']);
  expect(pull.head.sha).toBe(head);
  expect(github.files(head)).toEqual([mediaPath, 'src/content/settings/site.json']);

  // Reopening hydrates the branch's media as draft assets. Reject before any write.
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('link', { name: /サイト設定・問い合わせ先.*エントリを作成中/ }).click();
  await page.getByRole('link', { name: 'ワークフロー' }).click();
  await page.locator('a[href="#/collections/settings/entries/site?ref=workflow"]').click();
  await expect(email).toHaveValue('first@example.invalid');
  await email.fill('third@example.invalid');
  const reopenWrites = github.writes.length;
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '素材のアップロードは Git PR で行ってください。' })).toBeVisible();
  expect(github.writes).toHaveLength(reopenWrites);
  expect(pull.head.sha).toBe(head);
});

test('saves site and contact JSON and rejects an invalid contact state', async ({ cms: { page, github }, preview }) => {
  await signIn(page);
  await page.getByTestId('settings').click();
  await page.getByRole('link', { name: 'サイト設定・問い合わせ先', exact: true })
    .and(page.locator('a[href="#/collections/settings/entries/site"]')).click();
  await page.getByLabel('日本語 (必須)', { exact: true }).first().fill('日本語の紹介');
  await page.getByLabel('English (必須)', { exact: true }).first().fill('English introduction');
  await page.getByRole('combobox', { name: /掲載状態/ }).click();
  await page.getByRole('option', { name: 'preparing' }).click();
  await page.getByLabel(/^メールアドレス/).fill('owner@example.invalid');
  await page.getByLabel(/^注目作品スラッグ/).fill('fixture-existing-game');
  await page.getByLabel('日本語 (条件付き必須)', { exact: true }).fill('日本語フッター');
  await page.getByLabel('English (条件付き必須)', { exact: true }).fill('English footer');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText(/メールアドレス.*はこの設定では入力できません/)).toBeVisible();
  expect(github.writes).toEqual([]);
  await page.getByRole('combobox', { name: /掲載状態/ }).click();
  await page.getByRole('option', { name: 'available' }).click();
  await page.getByLabel(/^Web 承認番号/).fill('ISOLATED-APPROVAL');
  await capture(page, '04-site-contact');
  const pull = await save(page, github, 'settings', 'site');
  const path = 'src/content/settings/site.json';
  expect(github.files(pull.head.sha)).toEqual([path]);
  const result = settingsSchema.parse(JSON.parse(github.raw(path, pull.head.sha)!));
  expect(result).toEqual({
    ...JSON.parse(github.raw(path)!),
    featuredGameSlug: 'fixture-existing-game',
    brandIntro: { ja: '日本語の紹介', en: 'English introduction' },
    footerText: { ja: '日本語フッター', en: 'English footer' },
    contact: { state: 'available', email: 'owner@example.invalid', webApprovalRef: 'ISOLATED-APPROVAL' },
  });

  await preview.apply(github, pull.head.sha);
  await preview.build();
  const home = await preview.page('ja');
  expect(home).toContain('日本語の紹介');
  expect(home).toContain('日本語フッター');
  expect(home).toContain('/ja/games/fixture-existing-game/');
  expect(await preview.page('en/support')).toContain('mailto:owner@example.invalid');
});

test('saves FAQ JSON and edits the existing privacy policy in both languages', async ({ cms: { page, github }, preview }) => {
  await signIn(page);
  await page.getByTestId('faq').click();
  await page.getByRole('link', { name: 'FAQ 一覧' }).click();
  await expect(page.getByRole('button', { name: /add|追加/i })).toHaveCount(1);
  await page.getByRole('button', { name: /add|追加/i }).click();
  await page.getByLabel('FAQ ID (必須)', { exact: true }).fill('isolated-faq');
  await page.getByLabel(/^関連作品スラッグ/).fill('fixture-existing-game');
  await page.getByLabel('日本語 (必須)', { exact: true }).nth(0).fill('質問');
  await page.getByLabel('English (必須)', { exact: true }).nth(0).fill('Question');
  await page.getByLabel('日本語 (必須)', { exact: true }).nth(1).fill('回答');
  await page.getByLabel('English (必須)', { exact: true }).nth(1).fill('Answer');
  await capture(page, '05-faq');
  const faq = await save(page, github, 'faq', 'faq');
  expect(github.files(faq.head.sha)).toEqual(['src/content/support/faq.json']);
  const result = faqSchema.parse(JSON.parse(github.raw('src/content/support/faq.json', faq.head.sha)!));
  expect(result.items[0]).toMatchObject({ id: 'isolated-faq', gameSlug: 'fixture-existing-game', question: { ja: '質問', en: 'Question' }, answer: { ja: '回答', en: 'Answer' } });

  await expect(page.getByRole('button', { name: /ステータス.*下書き/ })).toBeVisible();
  const firstFaqCommit = faq.head.sha;
  const answer = page.getByLabel('English (必須)', { exact: true }).nth(1);
  if (!(await answer.isVisible())) {
    const summary = page.getByText('isolated-faq · 質問', { exact: true });
    await summary.locator('xpath=preceding-sibling::*[1]').getByRole('button').first().click();
  }
  await expect(answer).toBeVisible();
  await answer.fill('Updated FAQ answer');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => faq.head.sha).not.toBe(firstFaqCommit);
  expect(github.files(faq.head.sha)).toEqual(['src/content/support/faq.json']);
  expect(JSON.parse(github.raw('src/content/support/faq.json', faq.head.sha)!)).toEqual({
    ...result,
    items: [{ ...result.items[0], answer: { ja: '回答', en: 'Updated FAQ answer' } }],
  });

  await page.getByRole('link', { name: /FAQ.*エントリを作成中/ }).click();
  await page.getByTestId('legal').click();
  await page.locator('a[href="#/collections/legal/entries/privacy"]').click();
  const files = ['en', 'ja'].map(lang => `src/content/legal/${lang}/privacy.md`);
  for (const [index, title] of ['プライバシー', 'Privacy'].entries()) {
    const body = page.getByLabel(/^本文（/).nth(index);
    await expect(body).not.toBeEmpty();
    await body.fill((await body.inputValue()) + `\n## ${title}\n\n${title}\n`);
    await page.getByLabel(/^改定日（/).nth(index).fill('2026-06-01');
  }
  await capture(page, '06-privacy');
  const legal = await save(page, github, 'legal', 'privacy');
  expect(github.files(legal.head.sha)).toEqual(files);
  for (const path of files) {
    const saved = parseFrontmatter(github.raw(path, legal.head.sha)!);
    const original = parseFrontmatter(github.raw(path)!);
    expect(legalSchema.parse(saved.frontmatter)).toEqual({ ...legalSchema.parse(original.frontmatter), revisedDate: '2026-06-01' });
    expect(saved.content).toContain(original.content.trim());
  }

  await preview.apply(github, faq.head.sha, legal.head.sha);
  await preview.build();
  const support = await preview.page('en/support');
  expect(support).toContain('Question');
  expect(support).toContain('Updated FAQ answer');
  expect(await preview.page('ja/support')).toContain('回答');
  expect(await preview.page('en/privacy')).toContain('<h2 id="privacy">Privacy</h2>');
});

test('only edits text in the approved media registry and exposes no upload controls', async ({ cms: { page, github }, preview }) => {
  await signIn(page);
  await expect(page.getByRole('button', { name: /メディア|アップロード/ })).toHaveCount(0);
  await page.getByTestId('media').click();
  await page.getByRole('link', { name: '素材レジストリ' }).click();
  await expect(page.getByRole('button', { name: /追加|削除|アップロード/ })).toHaveCount(0);
  const registryRows = page.locator('[id^="items-field-"]').getByRole('button');
  await expect(page.getByText(/^brand-logo-ivory · .*キャプション$/)).toBeVisible();
  await expect(registryRows.nth(1)).toBeVisible();
  await registryRows.nth(1).click();
  await expect(page.getByLabel('素材 ID (必須)', { exact: true }).first()).not.toBeEditable();
  await expect(page.getByLabel('公開パス (必須)', { exact: true }).first()).toHaveValue('/media/brand-logo-ivory.png');
  await page.getByLabel('日本語 (必須)', { exact: true }).first().fill('ロゴのキャプション');
  await page.getByLabel('English (必須)', { exact: true }).first().fill('Logo caption');
  await page.getByLabel(/^日本語の代替テキスト/).first().fill('ロゴ');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText(/代替テキスト：日英両方を入力するか/)).toBeVisible();
  expect(github.writes).toEqual([]);
  await page.getByLabel(/^英語の代替テキスト/).first().fill('Logo');
  const path = 'src/content/media/registry.json';
  const initial = mediaSchema.parse(JSON.parse(github.raw(path)!));
  const rawRegistry = 'https://raw.githubusercontent.com' + rawPrefix + path;
  // A stale editor must not re-register an item removed from main.
  await page.route(rawRegistry, route => route.fulfill({
    json: { ...initial, items: initial.items.slice(1) }, headers: { 'Access-Control-Allow-Origin': origin },
  }));
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '説明文と代替テキストのみ更新できます。' })).toBeVisible();
  expect(github.writes).toEqual([]);
  await page.unroute(rawRegistry);

  await capture(page, '07-approved-media');
  const pull = await save(page, github, 'media', 'registry');
  expect(github.files(pull.head.sha)).toEqual([path]);
  initial.items[0]!.caption = { ja: 'ロゴのキャプション', en: 'Logo caption' };
  initial.items[0]!.alt = { ja: 'ロゴ', en: 'Logo' };
  expect(mediaSchema.parse(JSON.parse(github.raw(path, pull.head.sha)!))).toEqual(initial);

  await preview.apply(github, pull.head.sha);
  await preview.build();
  expect(await preview.page('en')).toContain('alt="Logo"');
});

for (const [index, lang] of ['ja', 'en'].entries()) {
  test(`creates and updates ${lang}-only news without writing an empty translation`, async ({ cms: { page, github } }) => {
    await signIn(page);
    await page.getByTestId('posts').click();
    await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
    const slug = 'isolated-' + lang;
    const title = 'One-language news';
    const path = `src/content/posts/${lang}/${slug}.md`;
    await page.getByLabel(/URL スラッグ/).first().fill(slug);
    await page.getByLabel(/^公開日（/).first().fill('2026-01-01');
    await fillLocalized(page, index, title);
    await page.getByLabel(/^概要/).nth(index).fill(title);
    if (lang === 'ja') await page.setViewportSize({ width: 390, height: 844 });
    const pull = await save(page, github, 'posts', slug);
    expect(github.files(pull.head.sha)).toEqual([path]);
    expect(parseFrontmatter(github.raw(path, pull.head.sha)!).frontmatter.seo).toEqual({
      title, description: title,
    });

    await expect(page.getByRole('button', { name: /ステータス.*下書き/ })).toBeVisible();
    await expect(page.getByLabel(/^タイトル/).nth(index)).toHaveValue(title);
    await expect(page.getByLabel(/^タイトル/).nth(1 - index)).toBeEmpty();
    await expect(page.getByLabel(/^公開日（/).first()).toHaveValue('2026-01-01');
    const previousCommit = pull.head.sha;
    await page.getByLabel(/^タイトル/).nth(index).fill('Updated one-language news');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect.poll(() => pull.head.sha).not.toBe(previousCommit).catch(async error => {
      throw new Error(`${error.message}\n${github.apiCalls.join(', ')}\n${await page.locator('body').innerText()}`);
    });
    expect(github.files(pull.head.sha)).toEqual([path]);
    expect(postSchema.parse(parseFrontmatter(github.raw(path, pull.head.sha)!).frontmatter).title)
      .toBe('Updated one-language news');
    expect(github.pulls).toHaveLength(1);
  });

  test(`labels and rejects incomplete ${lang} news fields before writing to GitHub`, async ({ cms: { page, github } }) => {
    await signIn(page);
    await page.getByTestId('posts').click();
    await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
    const language = lang === 'ja' ? '日本語' : '英語';
    const seoTitle = page.getByLabel('SEO タイトル (条件付き必須)', { exact: true }).nth(index);
    const seoDescription = page.getByLabel('SEO 説明 (条件付き必須)', { exact: true }).nth(index);
    const body = page.getByLabel(/^本文（/).nth(index);
    const saveButton = page.getByRole('button', { name: '保存', exact: true });
    const validation = page.getByRole('alert').filter({ hasText: language }).last();
    await page.getByLabel(/URL スラッグ/).first().fill('isolated-incomplete-fields');
    await page.getByLabel(/^タイトル/).nth(index).fill('One-language news');
    await page.getByLabel(/^概要/).nth(index).fill('Fixture excerpt');
    await body.fill('Fixture body');

    if (lang === 'ja') {
      await seoTitle.evaluate(input => input.scrollIntoView({ block: 'center' }));
      await capture(page, '08-news-seo-desktop');
      await page.setViewportSize({ width: 390, height: 844 });
      await seoTitle.scrollIntoViewIfNeeded();
      const bounds = await seoTitle.boundingBox();
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
      await expect(seoTitle).toBeInViewport();
      await capture(page, '09-news-seo-mobile');
    }
    await expect(page.getByRole('combobox', { name: /OGP 画像.*任意/ }).nth(index)).toBeVisible();
    await expect(seoTitle).toBeEmpty();
    await expect(seoDescription).toBeEmpty();
    await saveButton.click();
    await expect(validation).toContainText(/SEO タイトル.*SEO 説明.*必須項目です/);
    expect(github.writes).toHaveLength(0);

    await seoTitle.fill('Fixture SEO title');
    await saveButton.click();
    await expect(validation).toContainText('SEO 説明：必須項目です');
    await expect(validation).not.toContainText('SEO タイトル・SEO 説明');
    expect(github.writes).toHaveLength(0);

    await seoDescription.fill('Fixture SEO description');
    await body.fill('');
    await saveButton.click();
    await expect(validation).toContainText('本文は必須です');
    expect(github.writes).toHaveLength(0);
  });

}

test('rejects missing approval before saving and rejects invalid saved links and game references in preview', async ({
  cms: { page, github }, preview,
}) => {
  const slug = 'isolated-validation';
  await signIn(page);
  await page.getByTestId('posts').click();
  await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
  await page.getByLabel(/URL スラッグ/).first().fill(slug);
  await fillLocalized(page, 0, '検証用のお知らせ');
  await page.getByLabel(/^概要/).first().fill('検証用の概要');
  await page.getByLabel(/^この言語の公開承認/).first().click();
  await page.getByRole('combobox', { name: '公開候補 (必須)', exact: true }).first().click();
  await page.getByRole('option', { name: 'ready', exact: true }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'ready には Web 承認番号が必要です' })).toBeVisible();
  expect(github.writes).toEqual([]);

  await page.getByLabel(/^Web 承認番号/).first().fill('ISOLATED-APPROVAL');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: /日本語.*公開日が必要です/ })).toBeVisible();
  expect(github.writes).toEqual([]);
  await page.getByLabel(/^公開日（/).first().fill('2026-01-01');
  const body = page.getByLabel(/^本文（/).first();
  await body.fill('[範囲外](https://example.invalid/)');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '承認済み外部リンク' })).toBeVisible();
  expect(github.writes).toEqual([]);

  await body.fill('[関連作品](/ja/games/fixture-existing-game/)');
  const game = page.getByLabel(/^関連作品スラッグ/).first();
  await game.fill('missing-isolated-game');
  const pull = await save(page, github, 'posts', slug);
  await preview.apply(github, pull.head.sha);
  await expect(preview.build()).rejects.toThrow('game missing-isolated-game is missing or ineligible');

  const previous = pull.head.sha;
  await game.press('ControlOrMeta+a');
  await game.press('Backspace');
  await expect(game).toBeEmpty();
  await game.fill('fixture-existing-game');
  await expect(game).toHaveValue('fixture-existing-game');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => pull.head.sha).not.toBe(previous);
  await preview.apply(github, pull.head.sha);
  await preview.build();
  expect(await preview.page(`ja/news/${slug}`)).toContain('href="/ja/games/fixture-existing-game/"');
});

for (const [sourceIndex, sourceLang] of ['ja', 'en'].entries()) {
  test(`adds a translation to existing ${sourceLang}-only news and preserves the source`, async ({ cms: { page, github } }) => {
    const slug = 'existing-single-language';
    const sourcePath = `src/content/posts/${sourceLang}/${slug}.md`;
    const raw = await readFile(new URL('../../tests/fixtures/preview-article.md', import.meta.url), 'utf8');
    const source = raw.replace('important: false\n', [
      'important: false', 'publishDate: "2026-01-01"', 'gameSlug: fixture-existing-game', 'featuredImage: fixture-concept', '',
    ].join('\n')).replace('/en/news/', `/${sourceLang}/news/`);
    github.seedMain(sourcePath, source);

    await signIn(page);
    await page.getByTestId('posts').click();
    const sourceEntry = page.locator(`a[href="#/collections/posts/entries/${slug}"]`);
    const original = parseFrontmatter(source);
    await expect(sourceEntry).toHaveText(String(original.frontmatter.title));
    await sourceEntry.click();
    await expect(page.getByLabel(/^タイトル/).nth(sourceIndex)).toHaveValue(String(original.frontmatter.title));
    await expect(page.getByLabel(/^タイトル/).nth(1 - sourceIndex)).toBeEmpty();
    await expect(page.getByLabel(/^関連作品スラッグ/).first()).toHaveValue('fixture-existing-game');

    const translated = sourceLang === 'ja' ? 'English translation' : '日本語訳';
    const translationLang = sourceLang === 'ja' ? 'en' : 'ja';
    const translationPath = `src/content/posts/${translationLang}/${slug}.md`;
    await fillLocalized(page, 1 - sourceIndex, translated);
    await page.getByLabel(/^概要/).nth(1 - sourceIndex).fill(translated);
    const pull = await save(page, github, 'posts', slug);
    const savedSource = parseFrontmatter(github.raw(sourcePath, pull.head.sha)!);
    expect(savedSource.frontmatter).toEqual(original.frontmatter);
    expect(savedSource.content).toBe(original.content);
    const savedTranslation = postSchema.parse(parseFrontmatter(github.raw(translationPath, pull.head.sha)!).frontmatter);
    expect(savedTranslation.title).toBe(translated);
    expect(savedTranslation.localeReady).toBe(false);
    expect(postShared.strip().parse(savedTranslation)).toEqual(postShared.strip().parse(savedSource.frontmatter));
  });
}

test('an occupied workflow ref is not overwritten when the slug check misses a concurrent save', async ({
  cms: { page, github },
}) => {
  const slug = 'isolated-shared-slug';
  const path = `src/content/posts/ja/${slug}.md`;
  const startDraft = async (title: string) => {
    await signIn(page);
    await page.getByTestId('posts').click();
    await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
    await page.getByLabel(/URL スラッグ/).first().fill(slug);
    await fillLocalized(page, 0, title);
    await page.getByLabel(/^概要/).first().fill(title);
  };
  await startDraft('Original draft');
  const pull = await save(page, github, 'posts', slug);
  const firstSha = pull.head.sha;

  // A second editor's preflight can complete just before the first writer's ref is visible.
  await page.route(url => url.hostname === 'api.github.com' && url.pathname === repository + '/pulls', route =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: [], headers: { 'Access-Control-Allow-Origin': origin } })
      : route.continue());
  await startDraft('Competing draft');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Reference already exists' })).toBeVisible();
  expect(github.pulls).toHaveLength(1);
  expect(pull.head.sha).toBe(firstSha);
  expect(parseFrontmatter(github.raw(path, pull.head.sha)!).frontmatter.title).toBe('Original draft');
  expect(github.writes.filter(write => write.startsWith('PATCH'))).toEqual([]);
});

test('rejects a slug held by an English-only article even when the listing is stale', async ({ cms: { page, github } }) => {
  const slug = 'existing-single-language';
  const path = `src/content/posts/en/${slug}.md`;
  const original = await readFile(new URL('../../tests/fixtures/preview-article.md', import.meta.url), 'utf8');
  github.seedMain(path, original);
  await page.route(url => url.hostname === 'api.github.com' && url.pathname === repository + '/git/trees/main:src/content/posts',
    route => route.fulfill({ json: { tree: [] }, headers: { 'Access-Control-Allow-Origin': origin } }));

  await signIn(page);
  await page.getByTestId('posts').click();
  await page.getByRole('link', { name: /ニュース.*エントリを作成/ }).click();
  await page.getByLabel(/URL スラッグ/).first().fill(slug);
  await fillLocalized(page, 0, '日本語のお知らせ');
  await page.getByLabel(/^概要/).first().fill('日本語の概要');
  await page.getByRole('button', { name: '保存', exact: true }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'An entry already exists' })).toContainText(slug + '.md');
  expect(github.writes).toEqual([]);
  expect(github.pulls).toHaveLength(0);
  expect(github.raw(path)).toBe(original);
});

async function mediaDialog(page: Page, mobile = false) {
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 });
  await signIn(page);
  await page.getByRole('button', { name: '素材・トレーラー登録' }).click();
  const dialog = page.getByRole('dialog', { name: '素材・トレーラー登録' });
  await expect(dialog.getByText('ファイルを選択してください。', { exact: false })).toBeVisible();
  return dialog;
}

async function mediaApproval(dialog: Awaited<ReturnType<typeof mediaDialog>>) {
  for (const [label, value] of [
    ['権利台帳番号', 'FIXTURE-LICENSE'], ['GitHub 公開承認番号', 'FIXTURE-GH'], ['公式サイト掲載承認番号', 'FIXTURE-WEB'],
  ]) await dialog.getByLabel(label).fill(value);
  await dialog.getByRole('checkbox', { name: /公開 GitHub/ }).check();
  await dialog.getByRole('checkbox', { name: /公式サイト/ }).check();
}

test('WEB-017 validates images before sending and creates one approved image PR', async ({ cms: { page, github }, preview }) => {
  const prior = fixtureImage('fixture-hero', 'concept');
  const duplicate = await fixtureImageBytes(prior);
  github.seedMain('public' + prior.path, duplicate);
  const dialog = await mediaDialog(page);
  const image = dialog.getByLabel('画像ファイル');
  const check = dialog.getByRole('button', { name: 'ファイルを確認' });
  const submit = dialog.getByRole('button', { name: '登録 PR を作成' });
  const bytes = await fixtureImageBytes({ ...fixtureImage('approved-fixture', 'concept'), width: 301 });
  await image.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('bogus') });
  await check.click();
  await expect(dialog.getByRole('status')).not.toHaveText(/検査が完了|検査しています/);
  await expect(submit).toBeDisabled();
  await image.setInputFiles({ name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(8 * 1024 * 1024 + 1) });
  await check.click();
  await expect(dialog.getByRole('status')).toContainText('ファイル容量が範囲外');
  await image.setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: bytes });
  await dialog.getByLabel('素材 ID', { exact: true }).fill('../bad');
  await dialog.getByLabel('日本語キャプション').fill('登録テストの画像');
  await dialog.getByLabel('英語キャプション').fill('Registration fixture');
  await dialog.getByLabel('日本語 alt').fill('青い長方形');
  await dialog.getByLabel('英語 alt').fill('Blue rectangle');
  await check.click();
  await expect(dialog.getByRole('img')).toBeVisible();
  await expect(dialog.getByText(/png · 301 × 180.*SHA-256/)).toBeVisible();
  await submit.click();
  expect(github.writes).toEqual([]);
  await mediaApproval(dialog);
  await submit.click();
  await expect(dialog.getByRole('status')).toContainText('素材 ID は英小文字');
  await dialog.getByLabel('素材 ID', { exact: true }).fill(prior.id);
  await mediaApproval(dialog);
  await submit.click();
  await expect(dialog.getByRole('status')).toContainText('素材 ID は登録済み');
  await dialog.getByLabel('素材 ID', { exact: true }).fill('approved-fixture');
  await image.setInputFiles({ name: 'duplicate.png', mimeType: 'image/png', buffer: duplicate });
  await check.click();
  await expect(dialog.getByRole('status')).toContainText('検査が完了');
  await mediaApproval(dialog);
  await submit.click();
  await expect(dialog.getByRole('status')).toContainText('同じバイトの素材は登録済み');
  expect(github.writes).toEqual([]);
  await image.setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: bytes });
  await check.click();
  await expect(dialog.getByRole('status')).toContainText('検査が完了');
  await mediaApproval(dialog);
  await capture(page, 'web017-image-desktop');
  await submit.click();
  await expect(dialog.getByRole('link', { name: '登録 PR を開く' })).toBeVisible();
  const pull = github.pulls[0]!;
  const path = 'public/media/cms/approved-fixture.png';
  expect(github.files(pull.head.sha)).toEqual([path, 'src/content/media/registry.json']);
  expect(github.rawBytes(path, pull.head.sha)).toEqual(bytes);
  const { items } = mediaSchema.parse(JSON.parse(github.raw('src/content/media/registry.json', pull.head.sha)!));
  expect(items.at(-1)).toMatchObject({
    id: 'approved-fixture', licenseRecordId: 'FIXTURE-LICENSE', githubApprovalRef: 'FIXTURE-GH', webApprovalRef: 'FIXTURE-WEB',
    inspection: { approvedBy: 'hitosh308', format: 'png', size: bytes.length },
  });
  await preview.apply(github, pull.head.sha);
  github.mergeFixturePull(pull);
  await signIn(page);
  await page.getByTestId('media').click();
  await page.getByRole('link', { name: '素材レジストリ' }).click();
  await expect(page.getByText(/^approved-fixture · /)).toBeVisible();
  const row = page.locator('[id^="items-field-"]');
  const selected = row.getByLabel('素材 ID (必須)', { exact: true }).last();
  await row.getByRole('button').last().click();
  await expect(selected).toBeVisible();
  await expect(selected).toHaveValue('approved-fixture');
  const edited = {
    caption: { ja: '更新したキャプション', en: 'Updated fixture caption' },
    alt: { ja: '更新した代替テキスト', en: 'Updated fixture alt' },
  };
  await row.getByLabel('日本語 (必須)', { exact: true }).last().fill(edited.caption.ja);
  await row.getByLabel('English (必須)', { exact: true }).last().fill(edited.caption.en);
  await row.getByLabel(/^日本語の代替テキスト/).last().fill(edited.alt.ja);
  await row.getByLabel(/^英語の代替テキスト/).last().fill(edited.alt.en);
  const editPull = await save(page, github, 'media', 'registry');
  const registry = 'src/content/media/registry.json';
  expect(github.files(editPull.head.sha)).toEqual([registry]);
  expect(JSON.parse(github.raw(registry, editPull.head.sha)!)).toEqual({
    schemaVersion: 1, items: [...items.slice(0, -1), { ...items.at(-1), ...edited }],
  });
  expect(github.rawBytes(path, editPull.head.sha)).toEqual(bytes);
  expect(items.at(-1)?.inspection?.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  await preview.apply(github, editPull.head.sha);
  github.mergeFixturePull(editPull);
  await signIn(page);
  await page.getByRole('link', { name: /テスト作品/ }).click();
  for (const field of ['メイン画像', 'ギャラリー', 'OGP 画像']) {
    await page.getByRole('combobox', { name: new RegExp(field) }).first().fill('approved-fixture');
    await page.getByRole('option', { name: /approved-fixture/ }).click();
  }
  const gamePull = await save(page, github, 'games', 'fixture-existing-game');
  await preview.apply(github, gamePull.head.sha);
  await preview.build();
  expect(await preview.page('ja/games/fixture-existing-game')).toContain('/media/cms/approved-fixture.png');
});

test('WEB-019-FIX01 rejects duplicate SNS profiles and saves different accounts of the same kind', async ({
  cms: { page, github }, preview,
}) => {
  const settingsPath = 'src/content/settings/site.json';
  const initial = settingsSchema.parse(JSON.parse(github.raw(settingsPath)!));
  const first = {
    kind: 'x', url: 'https://x.com/web019_fixture', enabled: true,
    label: { ja: '隔離テスト 1', en: 'SNS fixture 1' }, webApprovalRef: 'FIXTURE-SNS-01',
  } as const;
  github.replaceMain(settingsPath, JSON.stringify({ ...initial, socialLinks: [first] }));

  await signIn(page);
  await page.getByTestId('settings').click();
  await page.locator('a[href="#/collections/settings/entries/site"]').click();
  await page.getByRole('button', { name: /Add SNS リンク|追加.*SNS リンク|SNS リンク.*追加/i }).click();
  await page.getByRole('combobox', { name: /^SNS 種別/ }).last().click();
  await page.getByRole('option', { name: 'X', exact: true }).click();
  const second = {
    ...first, url: 'https://twitter.com/WEB019_FIXTURE/', label: { ja: '隔離テスト 2', en: 'SNS fixture 2' },
    webApprovalRef: 'FIXTURE-SNS-02',
  };
  const url = page.getByLabel(/^SNS プロフィール URL/).last();
  await url.fill(second.url);
  await page.getByLabel(/^SNS 表示名（日本語）/).last().fill(second.label.ja);
  await page.getByLabel(/^SNS 表示名（英語）/).last().fill(second.label.en);
  await page.getByLabel(/^SNS の Web 承認番号/).last().fill(second.webApprovalRef);

  const saveButton = page.getByRole('button', { name: '保存', exact: true });
  const error = page.getByRole('alert').filter({ hasText: /2件目.*同じ SNS プロフィールは1回まで登録できます/ });
  const toggle = page.getByRole('switch', { name: /^SNS の掲載/ }).last();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await saveButton.click();
  await expect(error).toBeVisible();
  await toggle.click();
  await saveButton.click();
  await expect(error).toHaveCount(2);
  expect(github.writes).toEqual([]);

  const distinct = { ...second, url: 'https://x.com/web019_second' };
  await url.press('ControlOrMeta+a');
  await url.press('Backspace');
  await url.fill(distinct.url);
  const pull = await save(page, github, 'settings', 'site');
  expect(github.files(pull.head.sha)).toEqual([settingsPath]);
  expect(JSON.parse(github.raw(settingsPath, pull.head.sha)!)).toEqual({ ...initial, socialLinks: [first, distinct] });

  await preview.apply(github, pull.head.sha);
  await preview.build('release');
  for (const lang of ['ja', 'en'] as const) {
    const html = await preview.page(lang);
    for (const link of [first, distinct]) expect(html).toContain(`href="${link.url}" rel="external">${link.label[lang]}</a>`);
  }
  for (const enabled of [true, false]) {
    await preview.seed({ [settingsPath]: JSON.stringify({ ...initial, socialLinks: [first, { ...second, enabled }] }) });
    await expect(preview.build('release')).rejects.toThrow('Duplicate social profile');
  }
});

test('WEB-019 registers assets, saves bilingual settings and renders the isolated release', async ({
  cms: { page, github, serveFrom }, preview,
}) => {
  const registryPath = 'src/content/media/registry.json';
  const settingsPath = 'src/content/settings/site.json';
  const initial = settingsSchema.parse(JSON.parse(github.raw(settingsPath)!));
  const registry = mediaSchema.parse(JSON.parse(github.raw(registryPath)!));
  const navy = fixtureImage('brand-logo-navy', 'logo', true);
  registry.items.push(navy);
  const navyBytes = await fixtureImageBytes(navy, '#19253d');
  github.replaceMain(registryPath, JSON.stringify(registry));
  github.seedMain('public' + navy.path, navyBytes);
  await preview.seed({ [registryPath]: JSON.stringify(registry), ['public' + navy.path]: navyBytes });

  const logoId = 'fixture-new-logo';
  const iconId = 'fixture-site-icon';
  for (const [kind, id, dimensions] of [
    ['logo', logoId, { width: 1700, height: 1050 }],
    ['favicon', iconId, { width: 64, height: 64 }],
  ] as const) {
    const dialog = await mediaDialog(page);
    const shaBefore = github.writes.length;
    const fixture = { ...fixtureImage(id, kind, true), ...dimensions };
    const bytes = await fixtureImageBytes(fixture, '#36665f');
    const file = dialog.getByLabel('画像ファイル');
    const inspect = dialog.getByRole('button', { name: 'ファイルを確認' });
    const submit = dialog.getByRole('button', { name: '登録 PR を作成' });
    await dialog.getByLabel('種別').selectOption(kind);
    await dialog.getByLabel('素材 ID', { exact: true }).fill(id);
    await dialog.getByLabel('日本語キャプション').fill('隔離テスト素材');
    await dialog.getByLabel('英語キャプション').fill('Isolated fixture asset');

    if (kind === 'favicon') {
      const rectangle = await fixtureImageBytes({ ...fixture, height: 32 });
      await file.setInputFiles({ name: 'rectangle.png', mimeType: 'image/png', buffer: rectangle });
      await inspect.click();
      await expect(dialog.getByRole('status')).toContainText('検査が完了');
      await mediaApproval(dialog);
      await submit.click();
      await expect(dialog.getByRole('status')).toContainText('正方形の PNG');
      expect(github.writes).toHaveLength(shaBefore);
    }
    await file.setInputFiles({ name: id + '.png', mimeType: 'image/png', buffer: bytes });
    await inspect.click();
    await expect(dialog.getByRole('status')).toContainText('検査が完了');
    await mediaApproval(dialog);
    const prior = JSON.parse(github.raw(registryPath)!);
    await submit.click();
    await expect(dialog.getByRole('link', { name: '登録 PR を開く' })).toBeVisible();
    const pull = github.pulls[0]!;
    const assetPath = `public/media/cms/${id}.png`;
    expect(github.files(pull.head.sha)).toEqual([assetPath, registryPath]);
    const { items } = mediaSchema.parse(JSON.parse(github.raw(registryPath, pull.head.sha)!));
    expect(items.slice(0, -1)).toEqual(prior.items);
    expect(items.at(-1)).toMatchObject({
      id, kind, ...dimensions, githubApprovalRef: 'FIXTURE-GH', webApprovalRef: 'FIXTURE-WEB',
      inspection: { format: 'png', sha256: createHash('sha256').update(bytes).digest('hex') },
    });
    await preview.apply(github, pull.head.sha);
    github.mergeFixturePull(pull);
  }

  await signIn(page);
  await page.getByTestId('settings').click();
  await page.locator('a[href="#/collections/settings/entries/site"]').click();
  const saveButton = page.getByRole('button', { name: '保存', exact: true });
  const validation = page.getByRole('alert');
  const footer = page.getByLabel('フッター用ロゴ (任意)', { exact: true });
  const icon = page.getByLabel('ファビコン (任意)', { exact: true });
  await expect(icon.locator('option')).toHaveCount(2);
  await page.getByLabel('トップ用ロゴ (任意)', { exact: true }).selectOption(logoId);
  await footer.selectOption('brand-logo-ivory');
  await icon.selectOption(iconId);
  await page.getByLabel('サイト共通 OGP 画像 (任意)', { exact: true }).selectOption('fixture-concept');

  await page.getByLabel('SEO タイトル（日本語） (条件付き必須)', { exact: true }).fill('隔離テストのタイトル');
  await saveButton.click();
  await expect(validation.filter({ hasText: /トップページ SEO.*必須項目/ })).toBeVisible();
  expect(github.pulls).toHaveLength(0);
  await page.getByLabel(/^SEO タイトル（英語）/).fill('Isolated home title');
  await page.getByLabel(/^SEO 説明（日本語）/).fill('隔離テストの説明');
  await page.getByLabel(/^SEO 説明（英語）/).fill('Isolated home description');

  await page.getByRole('button', { name: /Add SNS リンク|追加.*SNS リンク|SNS リンク.*追加/i }).click();
  await page.getByRole('combobox', { name: /^SNS 種別/ }).click();
  await page.getByRole('option', { name: 'X', exact: true }).click();
  const url = page.getByLabel(/^SNS プロフィール URL/);
  const socialUrl = 'https://x.com/web019_fixture';
  await url.fill('https://x.com.example.invalid/web019_fixture');
  await page.getByLabel(/^SNS 表示名（日本語）/).fill('隔離テスト SNS');
  await page.getByLabel(/^SNS 表示名（英語）/).fill('Fixture social link');
  const approval = page.getByLabel(/^SNS の Web 承認番号/);
  await expect(approval).toHaveAccessibleName('SNS の Web 承認番号 (必須)');
  await approval.fill('FIXTURE-SNS-WEB');
  const enabled = page.getByRole('switch', { name: /^SNS の掲載/ });
  await expect(enabled).toHaveAttribute('aria-checked', 'false');
  await enabled.click();
  await saveButton.click();
  await expect(validation.filter({ hasText: /選択した SNS のプロフィール/ })).toBeVisible();
  expect(github.pulls).toHaveLength(0);
  // Decap restores the cursor on nested text fields when they first gain focus.
  await url.press('ControlOrMeta+a');
  await url.press('Backspace');
  await expect(url).toBeEmpty();
  await url.fill(socialUrl);

  const current = github.raw(registryPath)!;
  const withoutIcon = mediaSchema.parse(JSON.parse(current));
  withoutIcon.items = withoutIcon.items.filter(({ id }) => id !== iconId);
  github.replaceMain(registryPath, JSON.stringify(withoutIcon));
  const writesBefore = github.writes.length;
  await expect(icon).toHaveValue(iconId);
  await saveButton.click();
  await expect(validation.filter({ hasText: /ファビコン.*承認済み素材が見つかりません/ })).toBeVisible().catch(async error => {
    throw new Error(`${error.message}
CMS alerts: ${(await validation.allTextContents()).join(' | ')}`);
  });
  expect(github.writes).toHaveLength(writesBefore);
  github.replaceMain(registryPath, current);

  await enabled.scrollIntoViewIfNeeded();
  await capture(page, 'web019-cms-pc');
  await page.setViewportSize({ width: 390, height: 844 });
  await enabled.scrollIntoViewIfNeeded();
  await capture(page, 'web019-cms-mobile');
  const pull = await save(page, github, 'settings', 'site');
  expect(github.files(pull.head.sha)).toEqual([settingsPath]);
  const saved = settingsSchema.parse(JSON.parse(github.raw(settingsPath, pull.head.sha)!));
  expect(saved).toEqual({
    ...initial, homeLogo: logoId, footerLogo: 'brand-logo-ivory', favicon: iconId, defaultOgImage: 'fixture-concept',
    homeSeo: {
      title: { ja: '隔離テストのタイトル', en: 'Isolated home title' },
      description: { ja: '隔離テストの説明', en: 'Isolated home description' },
    },
    socialLinks: [{ kind: 'x', url: socialUrl, enabled: true, label: { ja: '隔離テスト SNS', en: 'Fixture social link' },
      webApprovalRef: 'FIXTURE-SNS-WEB' }],
  });
  await preview.apply(github, pull.head.sha);
  await preview.build('release');
  serveFrom(join(preview.directory, 'dist'));

  const publicPage = await page.context().newPage();
  for (const [size, width, height] of [['pc', 1440, 960], ['mobile', 390, 844]] as const) {
    await publicPage.setViewportSize({ width, height });
    for (const lang of ['ja', 'en'] as const) {
      await publicPage.goto(origin + `/${lang}/`);
      await expect(publicPage).toHaveTitle(saved.homeSeo!.title[lang] + ' | LATEED GAMES');
      await expect(publicPage.locator('meta[name=description]')).toHaveAttribute('content', saved.homeSeo!.description[lang]);
      await expect(publicPage.locator('meta[property="og:image"]')).toHaveAttribute('content', origin + '/media/fixture-concept.png');
      await expect(publicPage.locator('link[rel=icon]')).toHaveAttribute('href', `/media/cms/${iconId}.png`);
      await expect(publicPage.locator('.brand-logo img')).toHaveAttribute('src', `/media/cms/${logoId}.png`);
      await expect(publicPage.locator('.site-footer .wordmark img')).toHaveAttribute('src', '/media/brand-logo-ivory.png');
      const link = publicPage.getByRole('link', { name: saved.socialLinks[0]!.label[lang] });
      await expect(link).toHaveAttribute('href', socialUrl);
      expect(await publicPage.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await capture(publicPage, `web019-${lang}-${size}-top`);
      await link.scrollIntoViewIfNeeded();
      await capture(publicPage, `web019-${lang}-${size}-footer`);
    }
  }
  await publicPage.goto(origin + '/en/games/fixture-existing-game/');
  await expect(publicPage.locator('meta[property="og:image"]')).toHaveAttribute('content', origin + '/media/fixture-hero.png');
  await expect(publicPage.locator('link[rel=icon]')).toHaveAttribute('sizes', '64x64');
  await publicPage.close();

  await expect(page.getByRole('button', { name: /ステータス.*下書き/ })).toBeVisible();
  // Scope the unlabeled Decap controls to the first list item's toolbar.
  const socialRowButtons = page.locator('[id^="socialLinks-field-"] > :last-child > :first-child > :first-child > button');
  await expect(socialRowButtons).toHaveCount(2);
  if (!(await url.isVisible())) await socialRowButtons.first().click();
  const firstSha = pull.head.sha;
  const changedUrl = 'https://x.com/web019_second';
  await url.press('ControlOrMeta+a');
  await url.press('Backspace');
  await url.fill(changedUrl);
  await approval.press('ControlOrMeta+a');
  await approval.press('Backspace');
  await approval.fill('FIXTURE-SNS-WEB-02');
  await enabled.click();
  await footer.selectOption('');
  await saveButton.click();
  await expect.poll(() => pull.head.sha).not.toBe(firstSha);
  const disabledSha = pull.head.sha;
  const { footerLogo, ...disabled } = settingsSchema.parse(JSON.parse(github.raw(settingsPath, disabledSha)!));
  expect(footerLogo).toBeUndefined();
  expect(disabled.socialLinks).toEqual([{
    ...saved.socialLinks[0], url: changedUrl, webApprovalRef: 'FIXTURE-SNS-WEB-02', enabled: false,
  }]);
  await preview.apply(github, disabledSha);
  await preview.build('release');
  const hidden = await preview.page('en');
  expect(hidden).not.toContain(changedUrl);
  expect(hidden).toContain('/media/brand-logo-navy.png');

  await socialRowButtons.last().click();
  await saveButton.click();
  await expect.poll(() => pull.head.sha).not.toBe(disabledSha);
  expect(JSON.parse(github.raw(settingsPath, pull.head.sha)!).socialLinks).toEqual([]);

  await preview.seed({ [settingsPath]: JSON.stringify({ ...saved, favicon: 'unregistered-icon' }) });
  await expect(preview.build('release')).rejects.toThrow('[favicon]: missing, unapproved or ineligible asset');
  await preview.seed({ [settingsPath]: JSON.stringify({ ...saved, socialLinks: [{ ...saved.socialLinks[0], url: 'http://x.com/web019_fixture' }] }) });
  await expect(preview.build('release')).rejects.toThrow('Expected an HTTPS profile URL');
});

test('WEB-017 rejects a concurrent main update and aborts before creating a ref', async ({ cms: { page, github } }) => {
  const dialog = await mediaDialog(page);
  const bytes = await fixtureImageBytes({ ...fixtureImage('competing-fixture', 'concept'), width: 301 });
  await dialog.getByLabel('画像ファイル').setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: bytes });
  await dialog.getByLabel('素材 ID', { exact: true }).fill('competing-fixture');
  await dialog.getByLabel('日本語キャプション').fill('画像');
  await dialog.getByLabel('英語キャプション').fill('Fixture');
  await dialog.getByRole('button', { name: 'ファイルを確認' }).click();
  await expect(dialog.getByRole('status')).toContainText('検査が完了');
  await mediaApproval(dialog);

  let abortRequest: () => Promise<void> = async () => {};
  const sent = new Promise<void>(resolve => {
    void page.route('https://api.github.com' + repository + '/git/blobs', route => {
      if (route.request().method() !== 'POST') return route.continue();
      abortRequest = async () => { await route.abort().catch(() => {}); };
      resolve();
    });
  });
  await dialog.getByRole('button', { name: '登録 PR を作成' }).click();
  await sent;
  await dialog.getByRole('button', { name: '送信を中断' }).click();
  await abortRequest();
  await expect(dialog.getByRole('status')).toContainText('送信を中断');
  await page.unroute('https://api.github.com' + repository + '/git/blobs');
  expect(github.pulls).toEqual([]);
  expect(github.writes).toEqual([]);

  github.updateMainOnNextRead();
  await dialog.getByRole('button', { name: '登録 PR を作成' }).click();
  await expect(dialog.getByRole('status')).toContainText('編集中に main が更新されました');
  expect(github.pulls).toEqual([]);
  expect(github.writes).toEqual([]);
});

test('WEB-017 registers media and plays the signed isolated release before rollback', async ({
  cms: { page, github, serveFrom }, preview,
}, testInfo) => {
  testInfo.setTimeout(150_000);
  // Generate original silent fixture footage. Padding exercises the real JSON request size.
  const samplePath = testInfo.outputPath('fixture.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=24',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-movflags', '+faststart', samplePath]);
  const sample = await readFile(samplePath);
  const bytes = Buffer.alloc(16_572_414);
  sample.copy(bytes);
  bytes.writeUInt32BE(bytes.length - sample.length, sample.length);
  bytes.write('free', sample.length + 4);

  const registered = mediaSchema.parse(JSON.parse(github.raw('src/content/media/registry.json')!));
  const concept = registered.items.find(item => item.id === 'fixture-concept')!;
  concept.kind = 'videoPoster';
  github.replaceMain('src/content/media/registry.json', JSON.stringify(registered));
  const slug = 'fixture-existing-game';
  const old = {
    src: `/trailers/${slug}/old.mp4`,
    posterAsset: 'fixture-concept', webApprovalRef: 'FIXTURE-OLD', durationSeconds: 3,
    captions: { ja: `/trailers/${slug}/ja.vtt`, en: `/trailers/${slug}/en.vtt` },
  };
  const oldFiles = {
    ['public' + old.src]: sample,
    ['public' + old.captions.ja]: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n旧版\n'),
    ['public' + old.captions.en]: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nPrevious version\n'),
  };
  const oldCatalog = JSON.stringify({ [slug]: old });
  github.replaceMain('src/content/media/trailers.json', oldCatalog);
  for (const [path, bytes] of Object.entries(oldFiles)) github.seedMain(path, bytes);
  await preview.seed({
    ...oldFiles,
    'src/content/media/registry.json': JSON.stringify(registered),
    'src/content/media/trailers.json': oldCatalog,
    'src/content/media/web-009a-imp02-approval.json': JSON.stringify({
      approvalRef: old.webApprovalRef,
      files: Object.entries(oldFiles).map(([path, bytes]) => ({
        path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
        githubApproved: true, webApproved: true,
      })),
    }),
  });

  const release = await isolatedRelease(testInfo.outputPath('release'));
  const oldSha = 'a'.repeat(40);
  const newSha = 'b'.repeat(40);
  await release.publish(preview.directory, oldSha, 1);
  expect((await release.metadata()).sha).toBe(oldSha);
  serveFrom(release.web);

  let dialog = await mediaDialog(page, true);
  const posterId = 'fixture-new-poster';
  const poster = await fixtureImageBytes({ ...fixtureImage(posterId, 'videoPoster'), width: 301 });
  const posterPath = `/media/cms/${posterId}.png`;
  await dialog.getByLabel('画像ファイル').setInputFiles({ name: 'new-poster.png', mimeType: 'image/png', buffer: poster });
  await dialog.getByLabel('素材 ID', { exact: true }).fill(posterId);
  await dialog.getByLabel('種別').selectOption('videoPoster');
  await dialog.getByLabel('日本語キャプション').fill('新しいサムネイル');
  await dialog.getByLabel('英語キャプション').fill('New poster');
  await dialog.getByRole('button', { name: 'ファイルを確認' }).click();
  await expect(dialog.getByRole('status')).toContainText('検査が完了');
  await mediaApproval(dialog);
  await dialog.getByRole('button', { name: '登録 PR を作成' }).click();
  await expect(dialog.getByRole('link', { name: '登録 PR を開く' })).toBeVisible();
  const imagePull = github.pulls[0]!;
  await preview.apply(github, imagePull.head.sha);
  github.mergeFixturePull(imagePull);

  dialog = await mediaDialog(page, true);
  await dialog.getByLabel('登録内容').selectOption('trailer');
  await dialog.getByLabel('対象作品').selectOption('fixture-existing-game');
  await dialog.getByLabel('サムネイル素材').selectOption(posterId);
  await dialog.getByLabel('日本語の説明').fill('確認用の動画');
  await dialog.getByLabel('英語の説明').fill('Silent fixture footage');
  await dialog.getByLabel('焼き込み字幕言語').selectOption('ja');
  await dialog.getByLabel('MP4 ファイル').setInputFiles({ name: 'fixture.mp4', mimeType: 'video/mp4', buffer: bytes });
  const track = (body: string, end = '00:00:02.000') => Buffer.from(`WEBVTT\n\n00:00:00.000 --> ${end}\n${body}\n`);
  const upload = (name: string, buffer: Buffer) =>
    dialog.getByLabel(name).setInputFiles({ name: 'track.vtt', mimeType: 'text/vtt', buffer });
  const writesBeforeTrailer = github.writes.length;
  await upload('日本語 VTT', track('動作確認'));
  await upload('英語 VTT', track('Fixture caption', '00:00:08.000'));
  const check = dialog.getByRole('button', { name: 'ファイルを確認' });
  await check.click();
  await expect(dialog.getByRole('status')).toContainText('動画の範囲内');
  expect(github.writes).toHaveLength(writesBeforeTrailer);
  await upload('英語 VTT', track('Fixture caption'));
  await check.click();
  await expect(dialog.getByRole('status')).toContainText('検査が完了', { timeout: 15_000 });
  await expect(dialog.locator('video')).toHaveAttribute('playsinline', '');
  await expect(dialog.getByText(/16,572,414 バイト/)).toBeVisible();
  await mediaApproval(dialog);
  await capture(page, 'web017-trailer-mobile');
  const start = Date.now();
  await dialog.getByRole('button', { name: '登録 PR を作成' }).click();
  await expect(dialog.getByRole('link', { name: '登録 PR を開く' })).toBeVisible({ timeout: 45_000 });
  const revision = github.pulls[0]!.head.sha;
  const path = 'src/content/media/trailers.json';
  const catalog = trailerCatalogSchema.parse(JSON.parse(github.raw(path, revision)!));
  const trailer = catalog['fixture-existing-game']!;
  expect(github.files(revision)).toEqual([
    ...[...Object.keys(oldFiles), ...[trailer.captions.en, trailer.captions.ja, trailer.src].map(path => 'public' + path)].sort(), path,
  ]);
  expect(github.rawBytes('public' + trailer.src, revision)).toEqual(bytes);
  expect(trailer).toMatchObject({ durationSeconds: 3, posterAsset: posterId, burnedInCaptionLanguage: 'ja' });
  console.log(`WEB-017 mock PR: ${bytes.length} byte video, ${Math.ceil(bytes.length / 3) * 4} base64 bytes, ${Date.now() - start} ms`);
  await preview.apply(github, revision);
  await release.publish(preview.directory, newSha, 2);
  expect((await release.metadata()).sha).toBe(newSha);
  expect(await readFile(join(release.web, posterPath))).toEqual(poster);
  expect(createHash('sha256').update(await readFile(join(release.web, trailer.src))).digest('hex'))
    .toBe(trailer.submission?.files.video.sha256);
  await expect(readFile(join(release.web, old.src))).rejects.toMatchObject({ code: 'ENOENT' });
  for (const lang of ['ja', 'en'] as const) {
    await page.goto(origin + `/${lang}/games/${slug}/`);
    const trigger = page.locator('.game-hero [data-trailer-open]');
    const player = page.getByRole('dialog');
    const video = page.locator('.game-hero video');
    await expect(trigger.locator('img')).toHaveAttribute('src', posterPath);
    await trigger.click();
    await expect(player).toBeVisible();
    const playback = () => video.evaluate((node: HTMLVideoElement) => node.currentTime);
    await expect.poll(playback).toBeGreaterThan(0.1);
    await expect(video).toHaveAttribute('src', trailer.src);
    await video.evaluate((node: HTMLVideoElement) => {
      node.pause();
      node.currentTime = 0.8;
    });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.seeking)).toBe(false);
    for (const subtitle of ['ja', 'en'] as const) {
      const track = video.locator(`track[srclang=${subtitle}]`);
      await expect(track).toHaveAttribute('src', trailer.captions[subtitle]);
      await track.evaluate((node: HTMLTrackElement) => { node.track.mode = 'showing'; });
      await expect.poll(() => track.evaluate((node: HTMLTrackElement) => (node.track.activeCues?.[0] as VTTCue)?.text))
        .toBe(subtitle === 'ja' ? '動作確認' : 'Fixture caption');
      await track.evaluate((node: HTMLTrackElement) => { node.track.mode = 'disabled'; });
    }
    await video.evaluate((node: HTMLVideoElement) => {
      node.pause();
      node.currentTime = 2.25;
    });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => !node.seeking && node.currentTime)).toBeCloseTo(2.25, 1);
    await player.getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close' }).click();
    await expect(player).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await video.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
    await trigger.click();
    await expect(player).toBeVisible();
    await expect.poll(playback).toBeGreaterThan(2.25);
    await player.getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close' }).click();
  }

  await release.control('--rollback-dry-run');
  expect((await release.metadata()).sha).toBe(newSha);
  await release.control('--rollback');
  expect((await release.metadata()).sha).toBe(oldSha);
  expect(await readFile(join(release.web, old.src))).toEqual(sample);
  await expect(readFile(join(release.web, trailer.src))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(join(release.web, posterPath))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await release.admin()).toBe('CMS outside the deployment scope');
  expect((await release.history()).trim().split('\n').map(line => line.split(' ').slice(1, 3))).toEqual([
    ['--apply-pull', oldSha], ['--apply-pull', newSha], ['--rollback', oldSha],
  ]);
  await page.goto(origin + `/ja/games/${slug}/`);
  await page.locator('.game-hero [data-trailer-open]').click();
  const previous = page.getByRole('dialog').locator('video');
  await expect(previous).toHaveAttribute('src', old.src);
  await expect.poll(() => previous.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0.1);
});
