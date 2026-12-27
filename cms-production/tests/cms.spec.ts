import { chromium, expect, test as base, type Page } from '@playwright/test';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageCms } from '../package.mjs';

const origin = 'https://lateed-games.com';
const repository = '/repos/hitosh308/lateed-games';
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
  github: { authorizedUrl?: URL; apiCalls: string[] };
};

const test = base.extend<{
  php: { port: number; credentials: string };
  cms: MockBrowser;
  denyGitHub: boolean;
}>({
  denyGitHub: [false, { option: true }],
  cms: async ({ php, denyGitHub }, use, testInfo) => {
    const key = testInfo.outputPath('localhost.key');
    const cert = testInfo.outputPath('localhost.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const github: MockBrowser['github'] = { apiCalls: [] };
    const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (request, response) => {
      const host = request.headers.host;
      const url = new URL(request.url ?? '/', 'https://' + host);
      try {
        if (host === 'lateed-games.com') {
          const headers = Object.fromEntries(Object.entries(request.headers).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          ));
          const result = await forward(php.port, url.pathname + url.search, {
            ...headers, 'x-fixture-https': 'on',
          }, request.method);
          response.writeHead(result.status, result.headers).end(result.body);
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
          if (request.method === 'OPTIONS') return response.writeHead(204, headers).end();
          if (request.method !== 'GET' || request.headers.authorization !== 'token ' + token) {
            return response.writeHead(403, headers).end('{}');
          }
          github.apiCalls.push(url.pathname);
          const fixtures: Record<string, unknown> = {
            '/user': { id: 42, type: 'User', login: 'hitosh308', name: 'Mock Owner' },
            [repository]: { owner: { id: 42, type: 'User', login: 'hitosh308' }, permissions: { push: true } },
            [repository + '/git/trees/main']: { tree: [] },
            [repository + '/pulls']: [],
          };
          const result = fixtures[url.pathname];
          response.writeHead(result === undefined ? 404 : 200, headers).end(JSON.stringify(result ?? {}));
        } else {
          response.writeHead(404).end();
        }
      } catch {
        response.destroy();
      }
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const address = server.address() as { port: number };
    const hosts = ['lateed-games.com', 'github.com', 'api.github.com']
      .map(host => 'MAP ' + host + ' 127.0.0.1:' + address.port);
    try {
      const browser = await chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        args: ['--no-proxy-server', '--host-resolver-rules=' + [...hosts, 'MAP * ~NOTFOUND'].join(',')],
      });
      try {
        const context = await browser.newContext({ ignoreHTTPSErrors: true });
        await use({ page: await context.newPage(), github });
      } finally {
        await browser.close();
      }
    } finally {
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
  await login.click();
  await expect(page.getByRole('link', { name: 'CMS の利用状況' })).toBeVisible();
  expect(github.apiCalls).toContain('/user');
  expect(github.authorizedUrl?.searchParams.get('code_challenge_method')).toBe('S256');
  expect(github.authorizedUrl?.searchParams.has('scope')).toBe(false);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(token);
  expect((await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-LateedCmsOAuth')).toBeUndefined();
  await page.reload();
  await expect(login).toBeVisible();
});

test.describe('denied authorization', () => {
  test.use({ denyGitHub: true });

  test('returns to the signed-out CMS', async ({ cms: { page, github } }) => {
    await page.goto(origin + '/admin/');
    const login = page.getByRole('button', { name: loginName });
    await login.click();
    await expect(page.getByText('GitHub authorization failed.')).toBeVisible();
    await expect(login).toBeVisible();
    expect(github.apiCalls).toEqual([]);
  });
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
  expect((await forward(php.port, callbackPath, sameOrigin)).status).toBe(403);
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
  const mismatch = await forward(php.port, callbackPath + '?state=wrong', { ...sameOrigin, cookie });
  expect(mismatch.status).toBe(403);
  const valid = await forward(php.port, callback, { ...sameOrigin, cookie });
  expect(valid.status).toBe(200);
  expect(valid.headers['content-security-policy']).toMatch(/script-src 'nonce-[\w-]+'/);
  expect(valid.headers['referrer-policy']).toBe('no-referrer');

  const replay = await forward(php.port, callback, { ...sameOrigin, cookie });
  expect(replay.status).toBe(403);
  expect(replay.body.toString()).toBe('Request denied.');
});
