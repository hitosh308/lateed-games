import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const origin = 'https://cms.example.invalid';
const api = 'https://api.github.com';
const repository = 'example/cms-test';
const token = 'ghu_mock_browser_editor';
const bundle = fileURLToPath(new URL('../node_modules/decap-cms/dist/decap-cms.js', import.meta.url));

test('the bundled GitHub backend accepts an App user token from the popup', async ({ context, page }) => {
  const apiCalls = new Set<string>();
  const config = {
    load_config_file: false,
    backend: {
      name: 'github', repo: repository, branch: 'main', base_url: `${origin}/cms-oauth`,
      auth_endpoint: 'auth.php', site_domain: new URL(origin).hostname, auth_scope: 'public_repo',
      open_authoring: false, use_graphql: false,
    },
    publish_mode: 'editorial_workflow',
    media_folder: 'cms-prototype/media',
    collections: [{
      name: 'articles', label: 'Test articles', folder: 'cms-prototype/content/articles',
      fields: [{ name: 'title', label: 'Title', widget: 'string' }],
    }],
  };

  // Intercept every URL, including the popup's first navigation. The browser never contacts GitHub.
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname === '/admin/') {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><body><script>window.CMS_MANUAL_INIT = true</script><script src="/decap.js"></script>
          <script>CMS.init({config: ${JSON.stringify(config)}})</script>`,
      });
    }
    if (url.origin === origin && url.pathname === '/decap.js') {
      return route.fulfill({ path: bundle, contentType: 'application/javascript; charset=utf-8' });
    }
    if (url.origin === origin && url.pathname === '/cms-oauth/auth.php') {
      expect(Object.fromEntries(url.searchParams)).toEqual({
        provider: 'github', site_id: new URL(origin).hostname, scope: 'public_repo',
      });
      return route.fulfill({
        contentType: 'text/html',
        body: `<script>
          const handshake = 'authorizing:github';
          const reply = ${JSON.stringify(`authorization:github:success:${JSON.stringify({ token, provider: 'github' })}`)};
          addEventListener('message', event => {
            if (event.source === opener && event.origin === location.origin && event.data === handshake) {
              opener.postMessage(reply, location.origin);
            }
          });
          opener.postMessage(handshake, location.origin);
        </script>`,
      });
    }
    if (url.origin !== api) return route.abort();

    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'authorization, content-type',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.method()).toBe('GET');
    expect(await request.headerValue('authorization')).toBe(`token ${token}`);
    apiCalls.add(url.pathname);
    const repoPath = `/repos/${repository}`;
    const fixtures: Record<string, unknown> = {
      '/user': { id: 42, login: 'mock-editor', name: 'Mock Editor' },
      [repoPath]: { owner: { login: 'example' }, permissions: { push: true } },
      [`${repoPath}/git/trees/main`]: { tree: [] },
      [`${repoPath}/pulls`]: [],
    };
    if (url.pathname in fixtures) return route.fulfill({ json: fixtures[url.pathname], headers });
    return route.fulfill({ status: 404, json: { message: 'Unmocked API path' }, headers });
  });

  await page.goto(`${origin}/admin/`);
  const login = page.getByRole('button', { name: 'Login with GitHub' });
  await expect(login).toBeVisible();
  await login.click();
  await expect(page.getByRole('link', { name: 'Test articles' })).toBeVisible();
  expect(apiCalls).toContain('/user');
  expect(apiCalls).toContain(`/repos/${repository}`);
  expect(await page.evaluate(() => localStorage.getItem('decap-cms-user'))).toContain(token);
});
