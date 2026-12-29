import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sampleImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAIQAAAAASUVORK5CYII=',
  'base64',
);

const test = base.extend<{ cms: { url: string; repo: string } }>({
  cms: async ({}, use, testInfo) => {
    const processLog: string[] = [];
    const child = spawn(process.execPath, ['cms-prototype/local.mjs'], {
      cwd: root,
      env: {
        ...process.env,
        CMS_PROTOTYPE_PORT: '0',
        CMS_PROTOTYPE_SANDBOX_PARENT: testInfo.outputPath('sandbox'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stderr.on('data', (chunk: Buffer) => processLog.push(chunk.toString()));
    const lines = createInterface({ input: child.stdout });
    let url = '';
    let repo = '';
    try {
      for await (const line of lines) {
        if (line.startsWith('CMS ')) url = line.slice('CMS '.length);
        if (line.startsWith('Sandbox ')) repo = line.slice('Sandbox '.length);
        if (url && repo) break;
      }
      if (!url || !repo) throw new Error(processLog.join('\n') || 'CMS server failed to start.');
      await use({ url, repo });
    } finally {
      lines.close();
      child.kill();
    }
  },
});

function git(repo: string, ...args: string[]) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
}

async function signIn(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('link', { name: 'ワークフロー' })).toBeVisible();
}

async function capture(page: Page, filename: string) {
  const output = process.env.CMS_PROTOTYPE_CAPTURE_DIR;
  if (output) await page.screenshot({ path: join(resolve(output), filename), animations: 'disabled' });
}

test('loads the verified Decap browser bundle with patched trim', async ({ page, cms }) => {
  const bundleResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/admin/vendor/decap-cms.js'
    && response.request().resourceType() === 'script'
  );
  await signIn(page, cms.url);
  const bundle = await bundleResponse;
  expect(bundle.ok()).toBe(true);
  // Pin the reviewed bytes of the npm decap-cms@3.20.0 browser distribution.
  expect(createHash('sha256').update(await bundle.body()).digest('hex'))
    .toBe('4dee00f3b9dac859ad589cdfe7a821eb38e7f6dc8ffd0da7b21e6a0ef248b4d8');

  const sourceMapPath = new URL('../node_modules/decap-cms/dist/decap-cms.js.map', import.meta.url);
  const sourceMap = JSON.parse(await readFile(sourceMapPath, 'utf8')) as {
    sources: string[];
    sourcesContent: string[];
  };
  const trimSources = sourceMap.sources.filter((source) => source.endsWith('/node_modules/trim/index.js'));
  expect(trimSources).toHaveLength(1);
  const [trimSource] = trimSources;
  expect(trimSource).toContain('/trim@0.0.3/');
  const installedTrim = await readFile(new URL('../node_modules/trim/index.js', import.meta.url), 'utf8');
  expect(sourceMap.sourcesContent[sourceMap.sources.indexOf(trimSource)]).toBe(installedTrim);
});

test('creates, updates, reviews, publishes and deletes a bilingual Markdown entry with an image', async ({ page, cms }) => {
  const main = git(cms.repo, 'rev-parse', 'main');
  const draft = 'cms/prototype-articles/cms-test-article';
  const ja = 'cms-prototype/content/articles/ja/cms-test-article.md';
  const en = 'cms-prototype/content/articles/en/cms-test-article.md';
  const imagePath = 'public/admin/prototype-media/cms-test-cover.png';

  await signIn(page, cms.url);
  await expect(page.getByRole('link', { name: 'CMS 試作のサンプル記事' })).toBeVisible();
  await capture(page, 'collections.png');
  await page.getByRole('link', { name: '仮記事（Markdown）タイプのエントリを作成' }).click();

  const titles = page.getByLabel('タイトル', { exact: true });
  await titles.nth(0).fill('CMS test article');
  await titles.nth(1).fill('English prototype article');
  const bodies = page.locator('[data-slate-editor=true]');
  await bodies.nth(0).fill('試作用の記事本文です。');
  await bodies.nth(1).fill('English sample body.');

  await page.getByRole('button', { name: '画像を選択', exact: true }).first().click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'cms-test-cover.png',
    mimeType: 'image/png',
    buffer: sampleImage,
  });
  await expect(page.getByText('cms-test-cover.png', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '選択する', exact: true }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('保存済', { exact: true })).toBeVisible();
  const status = page.getByRole('button', { name: /ステータス:/ });
  await expect(status).toHaveText('ステータス: 下書き');
  expect(git(cms.repo, 'rev-parse', 'main')).toBe(main);
  expect(git(cms.repo, 'show', `${draft}:${ja}`)).toContain('試作用の記事本文です。');
  expect(git(cms.repo, 'show', `${draft}:${en}`)).toContain('English sample body.');
  for (const file of [ja, en]) {
    expect(git(cms.repo, 'show', `${draft}:${file}`)).toContain('/admin/prototype-media/cms-test-cover.png');
  }
  expect(execFileSync('git', ['-C', cms.repo, 'show', `${draft}:${imagePath}`])).toEqual(sampleImage);

  const draftBeforeUpdate = git(cms.repo, 'rev-parse', draft);
  await bodies.nth(1).fill('Updated English sample body.');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => git(cms.repo, 'rev-parse', draft)).not.toBe(draftBeforeUpdate);
  expect(git(cms.repo, 'show', `${draft}:${en}`)).toContain('Updated English sample body.');
  await expect(page.getByText('保存済', { exact: true })).toBeVisible();
  await status.click();
  await page.getByText('レビュー中', { exact: true }).click();
  await expect(status).toHaveText('ステータス: レビュー中');
  expect(git(cms.repo, 'rev-parse', 'main')).toBe(main);
  await page.goto(new URL('#/workflow', cms.url).href);
  const workflow = page.waitForResponse(response => {
    const request = response.request();
    return new URL(response.url()).pathname === '/api/v1' && request.method() === 'POST'
      && request.postDataJSON()?.action === 'unpublishedEntries';
  });
  await page.reload();
  expect((await workflow).ok()).toBe(true);
  await expect(page.getByText('CMS test article', { exact: true })).toBeVisible();
  await capture(page, 'workflow.png');

  await page.getByText('CMS test article', { exact: true }).click();
  await expect(status).toHaveText('ステータス: レビュー中');
  await expect(bodies.nth(1)).toHaveText('Updated English sample body.');
  await capture(page, 'editor.png');
  await status.click();
  await page.getByText('準備完了', { exact: true }).click();
  await expect(status).toHaveText('ステータス: 準備完了');
  await page.getByRole('button', { name: '公開', exact: true }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByText('公開する', { exact: true }).click();
  await expect.poll(() => git(cms.repo, 'branch', '--list', draft)).toBe('');
  expect(git(cms.repo, 'show', `main:${en}`)).toContain('Updated English sample body.');
  expect(git(cms.repo, 'rev-parse', 'main')).not.toBe(main);

  await page.getByRole('button', { name: /エントリを削除/ }).click();
  await expect.poll(() => git(cms.repo, 'ls-tree', '--name-only', 'main', ja, en)).toBe('');
});

test('creates and updates separate JSON locales, then deletes the unpublished entry', async ({ page, cms }) => {
  const main = git(cms.repo, 'rev-parse', 'main');
  const branch = 'cms/prototype-records/cms-test-record';
  const ja = 'cms-prototype/content/records/ja/cms-test-record.json';
  const en = 'cms-prototype/content/records/en/cms-test-record.json';

  await signIn(page, cms.url);
  await page.getByRole('link', { name: '仮データ（JSON）', exact: true }).click();
  await page.getByRole('link', { name: '仮データ（JSON）タイプのエントリを作成' }).click();
  const titles = page.getByLabel('タイトル', { exact: true });
  const summaries = page.getByLabel('概要', { exact: true });
  await titles.nth(0).fill('CMS test record');
  await titles.nth(1).fill('English prototype record');
  await summaries.nth(0).fill('日本語の仮データ');
  await summaries.nth(1).fill('English sample data');
  const save = page.getByRole('button', { name: '保存', exact: true });
  await save.click();
  await expect(page.getByText('保存済', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ステータス: 下書き' })).toBeVisible();
  expect(JSON.parse(git(cms.repo, 'show', `${branch}:${ja}`))).toEqual({
    title: 'CMS test record', summary: '日本語の仮データ',
  });
  expect(JSON.parse(git(cms.repo, 'show', `${branch}:${en}`))).toEqual({
    title: 'English prototype record', summary: 'English sample data',
  });

  await summaries.nth(0).fill('更新した日本語の仮データ');
  await save.click();
  await expect.poll(() => JSON.parse(git(cms.repo, 'show', `${branch}:${ja}`)).summary)
    .toBe('更新した日本語の仮データ');
  await expect(page.getByText('保存済', { exact: true })).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '未公開エントリを削除', exact: true }).click();
  await expect.poll(() => git(cms.repo, 'branch', '--list', branch)).toBe('');
  expect(git(cms.repo, 'rev-parse', 'main')).toBe(main);
});

test('the local proxy refuses other origins and exposed host names', async ({ request, cms }) => {
  const { origin, host } = new URL(cms.url);
  const url = new URL('/api/v1', cms.url).href;
  const data = { action: 'info' };
  const response = await request.post(url, { data, headers: { origin } });
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ type: 'local_git' });
  const deniedHeaders: Record<string, string>[] = [
    { host },
    { host, origin: 'https://elsewhere.example' },
    { host: 'example.invalid', origin },
  ];
  for (const headers of deniedHeaders) {
    expect((await request.post(url, { data, headers })).status()).toBe(403);
  }
});
