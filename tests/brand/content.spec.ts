import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { languages, messages } from '../../src/i18n/index.ts';
import { fixtureInput, gamePair, postFile } from '../fixtures/foundation.ts';
import { linkFixturePackages } from '../fixtures/isolated-modules.ts';

const exec = promisify(execFile);
const root = process.cwd();
const fixtureOrigin = 'http://brand-fixture.test';
const fixtureSettings = fixtureInput().settings;

async function populateFixture(project: string) {
  const reference = {
    licenseRecordId: 'fixture-license',
    githubApproved: true,
    webApproved: true,
    githubApprovalRef: 'fixture-github',
    webApprovalRef: 'fixture-web',
  };
  const items = [
    {
      ...reference, id: 'brand-logo-ivory', kind: 'logo', path: '/media/fixture-logo.png',
      width: 1700, height: 1050, alt: { ja: 'テストロゴ', en: 'Fixture logo' },
      caption: { ja: '検証用ロゴ', en: 'Test logo' },
    },
    {
      ...reference, id: 'fixture-art', kind: 'concept', path: '/media/fixture-art.png',
      width: 640, height: 360, alt: { ja: 'テスト画像', en: 'Fixture art' },
      caption: { ja: '検証用画像', en: 'Test art' },
    },
  ];
  await mkdir(join(project, 'public/media'), { recursive: true });
  await Promise.all(items.map(({ width, height, path }) =>
    sharp({ create: { width, height, channels: 3, background: '#617267' } }).png()
      .toFile(join(project, 'public', path))
  ));
  await writeFile(join(project, 'src/content/media/registry.json'), JSON.stringify({ schemaVersion: 1, items }));
  await writeFile(join(project, 'src/content/settings/site.json'), JSON.stringify({
    ...fixtureSettings, featuredGameSlug: 'featured-game',
  }));

  const games = [
    ...gamePair('featured-game', { sortOrder: 30, heroAsset: 'fixture-art' }),
    ...gamePair('first-game', { sortOrder: 10, publication: 'draft' }),
    ...gamePair('second-game', { sortOrder: 20, status: 'announced', platformLabelCode: 'steam' }),
  ];
  const days = ['2026-05-28', '2026-05-29', '2026-05-30', '2026-05-31'];
  const posts = [
    ...languages.flatMap((lang) => days.map((publishDate, index) =>
      postFile(lang, `post-${index + 1}`, { title: `Fixture ${index + 1}`, publishDate })
    )),
    postFile('en', 'english-only', { title: 'English fixture', publishDate: '2026-06-01' }),
  ];
  for (const { path, data, body } of [...games, ...posts]) {
    const file = join(project, 'src/content', path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `---\n${JSON.stringify(data)}\n---\n\n${body}\n`);
  }
}

test('isolated builds render empty and populated brand pages in both languages', async ({ page }) => {
  test.setTimeout(90_000);
  const project = await mkdtemp(join(tmpdir(), 'web008a-content-'));
  const build = () => exec(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: project,
    env: { ...process.env, SITE_BUILD_MODE: 'preview', SITE_BUILD_DATE: '2026-06-01', ASTRO_TELEMETRY_DISABLED: '1' },
  });
  const open = async (path: string) => {
    const response = await page.goto(fixtureOrigin + path);
    expect(response?.status()).toBe(200);
    return page.locator('.brand-page');
  };

  try {
    await Promise.all([
      ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
        cp(join(root, path), join(project, path), { recursive: true })),
      linkFixturePackages(root, project),
    ]);
    await Promise.all(['games', 'posts', 'media'].map((folder) =>
      rm(join(project, folder === 'media' ? 'public' : 'src/content', folder), { recursive: true, force: true })
    ));
    await writeFile(join(project, 'src/content/media/registry.json'), JSON.stringify({ schemaVersion: 1, items: [] }));
    await writeFile(join(project, 'src/content/settings/site.json'), JSON.stringify(fixtureSettings));
    await page.route(`${fixtureOrigin}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      const file = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
      await route.fulfill({ path: join(project, 'dist', file) });
    });

    await build();
    for (const lang of languages) {
      const ui = messages[lang];
      const home = await open(`/${lang}/`);
      await expect(home.getByText(fixtureSettings.brandIntro[lang])).toBeVisible();
      await expect(home.getByText(ui.noGames)).toBeVisible();
      await expect(home.getByText(ui.noNews)).toBeVisible();
      await expect(home.getByText(ui.imagePending)).toBeVisible();
      await expect(home.locator('.brand-game-card, .brand-news')).toHaveCount(0);
      const games = await open(`/${lang}/games/`);
      await expect(games.getByText(ui.noGames)).toBeVisible();
      await expect(games.locator('.brand-gallery')).toHaveCount(0);
    }

    await populateFixture(project);
    await build();
    for (const lang of languages) {
      const ui = messages[lang];
      const home = await open(`/${lang}/`);
      const logo = home.getByRole('img', { name: lang === 'ja' ? 'テストロゴ' : 'Fixture logo' });
      await expect(logo).toHaveJSProperty('naturalWidth', 1700);
      const featured = home.getByRole('article');
      await expect(featured).toHaveCount(1);
      await expect(featured.getByRole('link')).toHaveAttribute('href', `/${lang}/games/featured-game/`);
      await expect(featured.getByText(ui.conceptNote)).toBeVisible();

      const latest = home.locator('.brand-news');
      const expected = lang === 'ja' ? ['post-4', 'post-3', 'post-2'] : ['english-only', 'post-4', 'post-3'];
      expect(await latest.getByRole('link').evaluateAll((links) =>
        links.map((link) => link.getAttribute('href'))
      )).toEqual(expected.map((slug) => `/${lang}/news/${slug}/`));
      await expect(latest.locator('time[datetime="2026-05-31"]')).toBeVisible();
      await latest.getByRole('link').first().click();
      await expect(page.locator('main h1')).toHaveText(lang === 'ja' ? 'Fixture 4' : 'English fixture');

      const games = await open(`/${lang}/games/`);
      const cards = games.getByRole('article');
      await expect(cards).toHaveCount(3);
      expect(await cards.getByRole('link').evaluateAll((links) =>
        links.map((link) => link.getAttribute('href'))
      )).toEqual(['first-game', 'second-game', 'featured-game'].map((slug) => `/${lang}/games/${slug}/`));
      await expect(cards.nth(0).getByText(ui.draft)).toBeVisible();
      await expect(cards.nth(0).getByText(ui.platform.steam_planned)).toBeVisible();
      await expect(cards.nth(1).getByText(ui.status.announced)).toBeVisible();
      await expect(cards.nth(1).getByText(ui.platform.steam, { exact: true })).toBeVisible();
      await expect(cards.nth(2).getByText(ui.candidate)).toBeVisible();
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
