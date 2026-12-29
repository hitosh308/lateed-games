import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { brandLabels } from '../../src/components/brand/labels.ts';
import { languages, messages, type Language } from '../../src/i18n/index.ts';
import { fixtureInput, gamePair, postFile } from '../fixtures/foundation.ts';
import { copyMediaFixtureProject, registerLegacyFixtureTrailers } from '../fixtures/isolated-media.ts';

const exec = promisify(execFile);
const root = process.cwd();
const fixtureOrigin = 'http://brand-fixture.test';
const fixtureSettings = fixtureInput().settings;
const heroPath = '/media/fixture-art.png';
const posterPath = '/media/fixture-poster.png';
const captions = { ja: '字幕の動作確認', en: 'Caption fixture' };
const featuredVideo = '/trailers/featured-game/fixture.webm';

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
      ...reference, id: 'fixture-art', kind: 'concept', path: heroPath,
      width: 640, height: 360, alt: { ja: 'テスト画像', en: 'Fixture art' },
      caption: { ja: '検証用画像', en: 'Test art' },
    },
    {
      ...reference, id: 'fixture-poster', kind: 'videoPoster', path: posterPath,
      width: 320, height: 180, alt: { ja: 'テストポスター', en: 'Fixture poster' },
      caption: { ja: '検証用ポスター', en: 'Test poster' },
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
    ...gamePair('second-game', { sortOrder: 20, status: 'announced', platformLabelCode: 'steam', heroAsset: 'fixture-art' }),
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

async function registerFixtureTrailers(project: string) {
  const registrations = Object.fromEntries(['featured-game', 'first-game'].map((slug) => {
    const path = `/trailers/${slug}/`;
    return [slug, {
      src: path + 'fixture.webm', posterAsset: 'fixture-poster', webApprovalRef: 'FIXTURE', durationSeconds: 5,
      captions: { ja: path + 'ja.vtt', en: path + 'en.vtt' },
    }];
  }));
  await registerLegacyFixtureTrailers(project, registrations, await readFile(join(root, 'tests/brand/fixtures/trailer.webm')));
}

async function capture(page: Page, name: string, fullPage = true) {
  if (process.env.BRAND_TRAILER_SCREENSHOTS === '1') {
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage });
  }
}

async function checkFeaturedTrailer(page: Page, lang: Language, mediaRequests: string[]) {
  const featured = page.locator('.brand-game-featured');
  const image = featured.locator('.brand-game-media img');
  const play = featured.getByRole('button', { name: lang === 'ja' ? 'トレーラーを見る · 0:05' : 'Watch trailer · 0:05' });
  const close = page.getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close' });
  const dialog = page.getByRole('dialog');
  const video = featured.locator('video');

  await expect(featured.locator('.trailer-overlay')).toHaveCount(1);
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('src', heroPath);
  await expect(image).toHaveJSProperty('naturalWidth', 640);
  await expect(play.locator('time')).toHaveAttribute('datetime', 'PT5S');
  await expect(featured.locator('.trailer-note')).toHaveText(/開発イメージ|Development concept/);

  for (const width of [320, 390, 767, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // Read all rectangles within one layout snapshot, not across separate browser calls.
    const { bounds, trigger, details, scrollWidth } = await featured.evaluate((node) => {
      const rect = (selector: string) => {
        const { x, y, width, height } = node.querySelector(selector)!.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        bounds: rect('.brand-game-media img'),
        trigger: rect('button[data-trailer-open]'),
        details: rect('.brand-game-details'),
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    expect(scrollWidth).toBe(width);
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBeGreaterThan(0);
    expect(details.width).toBeGreaterThan(0);
    expect(details.height).toBeGreaterThan(0);
    expect(trigger).toEqual(bounds);
    if (width < 768) expect(details.y).toBeGreaterThan(bounds.y + bounds.height);
    else expect(details.x).toBeGreaterThan(bounds.x + bounds.width);
  }
  await capture(page, `with-trailer-${lang}-desktop`);
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, `with-trailer-${lang}-mobile`);

  await expect(video).toHaveAttribute('preload', 'none');
  await expect(video).not.toHaveAttribute('src');
  await expect(video).not.toHaveAttribute('autoplay');
  await expect(video).not.toHaveAttribute('loop');
  await expect(video.locator('track[src]')).toHaveCount(0);
  expect(mediaRequests).toEqual([]);
  await page.getByRole('link', { name: messages[lang].allGames }).focus();
  await page.keyboard.press('Tab');
  await expect(play).toBeFocused();
  const requestedVideo = page.waitForRequest((request) => new URL(request.url()).pathname === featuredVideo);
  await page.keyboard.press('Enter');
  await requestedVideo;
  await expect(dialog).toBeVisible();
  await expect(close).toBeFocused();
  await expect(dialog.getByText(/開発イメージ|Development concept/)).toBeVisible();
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0.1);
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => {
    const track = [...node.textTracks].find((item) => item.mode === 'showing');
    return track && { lang: track.language, text: (track.activeCues?.[0] as VTTCue | undefined)?.text };
  })).toEqual({ lang, text: captions[lang] });
  await capture(page, `trailer-modal-${lang}-mobile`, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture(page, `trailer-modal-${lang}-desktop`, false);

  const otherLang = lang === 'ja' ? 'en' : 'ja';
  await video.evaluate((node: HTMLVideoElement, language) => {
    for (const track of node.textTracks) track.mode = track.language === language ? 'showing' : 'disabled';
  }, otherLang);
  await expect.poll(() => video.evaluate((node: HTMLVideoElement, language) => {
    const track = [...node.textTracks].find((item) => item.language === language);
    return (track?.cues?.[0] as VTTCue | undefined)?.text;
  }, otherLang)).toBe(captions[otherLang]);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(play).toBeFocused();
  await expect(video).toHaveJSProperty('paused', true);
  const pausedTime = await video.evaluate((node: HTMLVideoElement) => node.currentTime);
  await play.click();
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(pausedTime);
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(play).toBeFocused();
  await expect(video).toHaveJSProperty('paused', true);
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
    await copyMediaFixtureProject(root, project);
    await writeFile(join(project, 'src/content/settings/site.json'), JSON.stringify(fixtureSettings));
    await page.route(`${fixtureOrigin}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      // Serve mock playback assets outside the build's approved public files.
      if (pathname.startsWith('/trailers/')) {
        if (pathname.endsWith('/fixture.webm')) {
          await route.fulfill({ path: join(root, 'tests/brand/fixtures/trailer.webm'), contentType: 'video/webm' });
          return;
        }
        const lang = languages.find((language) => pathname.endsWith(`/${language}.vtt`));
        if (lang) {
          await route.fulfill({
            contentType: 'text/vtt', body: `WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n${captions[lang]}\n`,
          });
          return;
        }
      }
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
      await expect(home.locator('.brand-game-card, .brand-news, [data-trailer-player]')).toHaveCount(0);
      const games = await open(`/${lang}/games/`);
      await expect(games.getByText(ui.noGames)).toBeVisible();
      await expect(games.locator('.brand-gallery')).toHaveCount(0);
    }

    await populateFixture(project);
    await registerFixtureTrailers(project);
    await build();
    const mediaRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/trailers/')) mediaRequests.push(pathname);
    });
    for (const lang of languages) {
      const ui = messages[lang];
      mediaRequests.length = 0;
      const home = await open(`/${lang}/`);
      const logo = home.getByRole('img', { name: lang === 'ja' ? 'テストロゴ' : 'Fixture logo' });
      await expect(logo).toHaveJSProperty('naturalWidth', 1700);
      const featured = home.getByRole('article');
      await expect(featured).toHaveCount(1);
      await expect(featured.getByRole('link')).toHaveAttribute('href', `/${lang}/games/featured-game/`);
      await expect(featured.locator('figcaption').getByText(ui.conceptNote)).toBeVisible();
      await checkFeaturedTrailer(page, lang, mediaRequests);
      expect(mediaRequests).toContain(featuredVideo);
      await featured.getByRole('link').click();
      await expect(page).toHaveURL(`${fixtureOrigin}/${lang}/games/featured-game/`);
      await open(`/${lang}/`);

      const latest = home.locator('.brand-news');
      const expected = lang === 'ja' ? ['post-4', 'post-3', 'post-2'] : ['english-only', 'post-4', 'post-3'];
      expect(await latest.getByRole('link').evaluateAll((links) =>
        links.map((link) => link.getAttribute('href'))
      )).toEqual(expected.map((slug) => `/${lang}/news/${slug}/`));
      await expect(latest.locator('time[datetime="2026-05-31"]')).toBeVisible();
      await latest.getByRole('link').first().click();
      await expect(page.locator('main h1')).toHaveText(lang === 'ja' ? 'Fixture 4' : 'English fixture');

      await open(`/${lang}/`);
      await home.getByRole('link', { name: brandLabels[lang].viewSupport }).click();
      await expect(page).toHaveURL(`${fixtureOrigin}/${lang}/support/`);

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
      await expect(games.locator('[data-trailer-player]')).toHaveCount(0);
    }

    await writeFile(join(project, 'src/content/settings/site.json'), JSON.stringify({
      ...fixtureSettings, featuredGameSlug: 'second-game',
    }));
    await build();
    for (const lang of languages) {
      const home = await open(`/${lang}/`);
      const featured = home.locator('.brand-game-featured');
      await expect(featured.getByRole('link')).toHaveAttribute('href', `/${lang}/games/second-game/`);
      await expect(featured.locator('.brand-game-media img')).toHaveAttribute('src', heroPath);
      await expect(home.locator('[data-trailer-player]')).toHaveCount(0);
      await capture(page, `without-trailer-${lang}-desktop`);
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, `without-trailer-${lang}-mobile`);
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    await writeFile(join(project, 'src/content/settings/site.json'), JSON.stringify(fixtureSettings));
    await build();
    for (const lang of languages) {
      const home = await open(`/${lang}/`);
      const featured = home.locator('.brand-game-featured');
      await expect(featured.getByRole('link')).toHaveAttribute('href', `/${lang}/games/first-game/`);
      await expect(featured.locator('.trailer-overlay img')).toHaveAttribute('src', posterPath);
      await expect(featured.locator('video')).toHaveAttribute('data-src', '/trailers/first-game/fixture.webm');
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
