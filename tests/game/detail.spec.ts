import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { languages, messages } from '../../src/i18n/index';

const exec = promisify(execFile);
const root = process.cwd();
const steamFixture = 'https://store.steampowered.com/app/9999999999/';
const demoFixture = 'https://play.lateed-games.com/fixture-announced/';
const fixtureOrigin = 'https://web-009b.test';

for (const [lang, width] of [['ja', 320], ['en', 1440]] as const) {
  test(`game preview uses localized placeholders and navigation (${lang}, ${width}px)`, async ({ page }) => {
    const ui = messages[lang];
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${lang}/games/the-last-world/`);
    const main = page.getByRole('main');
    const detail = main.getByRole('article');
    await expect(main).toHaveAttribute('data-theme', 'the-last-world');
    const title = detail.getByRole('heading', { level: 1 });
    await expect(title).toHaveText('THE LAST WORLD');
    for (const heading of [ui.story, ui.features, ui.gallery, ui.platform.steam_planned, ui.relatedPosts, ui.support]) {
      await expect(detail.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    }
    await expect(detail.getByText(ui.imagePending, { exact: true })).toHaveCount(4);
    await expect(detail.locator('img, dialog, time')).toHaveCount(0);
    await expect(detail.getByText(ui.status.development)).toBeVisible();
    const hero = detail.getByRole('region', { name: 'THE LAST WORLD' });
    const heroImage = await hero.getByText(ui.imagePending).boundingBox();
    expect(heroImage).toMatchObject({ x: 0, width });
    expect((await title.boundingBox())!.y).toBeGreaterThan(heroImage!.y + heroImage!.height);
    const tiles = await detail.locator('.gallery-grid .media-placeholder').all();
    const [first, second] = await Promise.all(tiles.map((tile) => tile.boundingBox()));
    if (width < 768) {
      expect(second!.x).toBe(first!.x);
      expect(second!.y).toBeGreaterThan(first!.y);
    } else {
      expect(second!.y).toBe(first!.y);
      expect(second!.x).toBeGreaterThan(first!.x);
    }

    const release = detail.getByRole('region', { name: ui.releaseInfo });
    await expect(release.getByRole('link', { name: ui.cta.readDevelopment })).toHaveAttribute('href', `/${lang}/news/`);
    await expect(detail.locator('a[href*="steampowered.com"]')).toHaveCount(0);
    expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBe(width);

    await detail.getByRole('link', { name: ui.faq }).click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/support/$`));
    await page.goBack();
    await release.getByRole('link', { name: ui.cta.readDevelopment }).click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/news/$`));
  });
}

test('static game pages render approved CTA states, media, release dates and localized related news', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const temp = await mkdtemp(join(tmpdir(), 'web009b-build-'));
  try {
    await buildFixture(temp);
    await page.route(`${fixtureOrigin}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      const response = join(temp, 'dist', path.endsWith('/') ? path + 'index.html' : path);
      await route.fulfill({ path: response });
    });

    for (const lang of languages) {
      const ui = messages[lang];
      await page.setViewportSize({ width: lang === 'ja' ? 320 : 1440, height: 900 });
      for (const [slug, key] of [
        ['fixture-announced', 'steamWishlist'], ['fixture-released', 'steamPurchase'], ['fixture-sale', 'steamCheck'],
      ] as const) {
        await page.goto(`${fixtureOrigin}/${lang}/games/${slug}/`);
        const cta = page.getByRole('link', { name: ui.cta[key], exact: true });
        await expect(cta).toHaveCount(2);
        for (const link of await cta.all()) {
          await expect(link).toHaveAttribute('href', steamFixture);
          await expect(link).toHaveAttribute('rel', 'external');
        }
      }

      for (const slug of ['fixture-draft', 'fixture-no-link']) {
        await page.goto(`${fixtureOrigin}/${lang}/games/${slug}/`);
        await expect(page.getByText(ui.ctaUnavailable)).toHaveCount(2);
        await expect(page.getByRole('link', { name: ui.cta.steamWishlist })).toHaveCount(0);
        await expect(page.getByRole('link', { name: ui.cta.playDemo })).toHaveCount(0);
        await expect(page.locator('article time')).toHaveCount(0);
      }

      await page.goto(`${fixtureOrigin}/${lang}/games/fixture-announced/`);
      const localized = fixtureCopy[lang];
      const detail = page.getByRole('article');
      await expect(page.getByRole('main')).toHaveAttribute('data-theme', 'brand');
      await expect(detail.getByRole('heading', { level: 1 })).toHaveText(localized.title);
      await expect(detail.getByRole('heading', { level: 2, name: localized.storyHeading })).toBeVisible();
      await expect(detail.locator('.prose-body strong')).toHaveText(localized.story);
      await expect(detail.getByRole('heading', { level: 3, name: localized.feature })).toBeVisible();
      await expect(detail.locator('time[datetime="2099-06-15"]')).toBeVisible();
      const hero = detail.getByRole('region', { name: localized.title });
      await expect(hero.getByRole('link', { name: ui.cta.playDemo })).toHaveAttribute('href', demoFixture);
      const heroImage = hero.getByRole('img');
      await expect(heroImage).toHaveAttribute('fetchpriority', 'high');
      await expect.poll(() => heroImage.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(320);
      await expect(hero.getByText(ui.conceptNote)).toBeVisible();
      await expect(detail.getByText(ui.imagePending)).toHaveCount(1);
      expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBe(lang === 'ja' ? 320 : 1440);

      const gallery = detail.locator('[data-game-gallery]');
      const [first, second] = [gallery.getByRole('link').nth(0), gallery.getByRole('link').nth(1)];
      const dialog = gallery.getByRole('dialog', { name: ui.gallery });
      await expect(first).toHaveAttribute('href', '/media/fixture-concept.png');
      await expect(second).toHaveAttribute('href', '/media/fixture-illustration.png');
      await first.focus();
      await first.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: localized.close })).toBeFocused();
      await expect(dialog.getByRole('status')).toHaveText('1 / 2');
      await expect(dialog.getByText(ui.conceptNote)).toBeVisible();
      await page.keyboard.press('ArrowLeft');
      await expect(dialog.getByRole('status')).toHaveText('2 / 2');
      await expect(dialog.getByText(localized.illustration)).toBeVisible();
      await expect(dialog.getByText(ui.conceptNote)).toHaveCount(0);
      await expect.poll(() => dialog.locator('img').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(240);
      await dialog.getByRole('button', { name: localized.next }).click();
      await expect(dialog.getByRole('status')).toHaveText('1 / 2');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(first).toBeFocused();
      await second.click();
      await expect(dialog.getByRole('status')).toHaveText('2 / 2');
      await dialog.getByRole('button', { name: localized.close }).click();
      await expect(second).toBeFocused();

      await detail.getByRole('link', { name: localized.news }).click();
      await expect(page).toHaveURL(`${fixtureOrigin}/${lang}/news/fixture-news/`);
    }

    const noScript = await browser.newContext({ javaScriptEnabled: false });
    try {
      const fallback = await noScript.newPage();
      await fallback.route(`${fixtureOrigin}/**`, async (route) => {
        const path = new URL(route.request().url()).pathname;
        await route.fulfill({ path: join(temp, 'dist', path.endsWith('/') ? path + 'index.html' : path) });
      });
      await fallback.goto(`${fixtureOrigin}/en/games/fixture-announced/`);
      await fallback.locator('[data-game-gallery] a').first().click();
      await expect(fallback).toHaveURL(`${fixtureOrigin}/media/fixture-concept.png`);
    } finally {
      await noScript.close();
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

const fixtureCopy = {
  ja: {
    title: '試験用の作品', storyHeading: '試験用の世界観', story: '動作確認用の本文',
    feature: '試験用の特徴', news: '試験用のお知らせ',
    concept: '試験用の図形', illustration: '試験用のイラスト',
    close: '閉じる', next: '次の画像',
  },
  en: {
    title: 'Fixture game', storyHeading: 'Fixture setting', story: 'Fixture story text',
    feature: 'Fixture feature', news: 'Fixture news',
    concept: 'Fixture shape', illustration: 'Fixture illustration',
    close: 'Close', next: 'Next image',
  },
};

function markdown(data: Record<string, unknown>, body: string) {
  const frontmatter = Object.entries(data).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

async function buildFixture(temp: string) {
  await Promise.all([
    ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
      cp(join(root, path), join(temp, path), { recursive: true })),
    symlink(join(root, 'node_modules'), join(temp, 'node_modules'), 'dir'),
  ]);

  const mediaDir = join(temp, 'public', 'media');
  await mkdir(mediaDir, { recursive: true });
  const items = await Promise.all([
    { kind: 'concept', width: 320, height: 180, color: '#274a58' },
    { kind: 'illustration', width: 240, height: 320, color: '#965140' },
  ].map(async ({ kind, width, height, color }) => {
    const id = `fixture-${kind}`;
    await sharp({ create: { width, height, channels: 3, background: color } })
      .png().toFile(join(mediaDir, `${id}.png`));
    const copy = kind === 'concept' ? 'concept' : 'illustration';
    return {
      id, kind, width, height, path: `/media/${id}.png`,
      alt: { ja: fixtureCopy.ja[copy], en: fixtureCopy.en[copy] },
      caption: { ja: fixtureCopy.ja[copy], en: fixtureCopy.en[copy] },
      licenseRecordId: 'FIXTURE', githubApproved: true, webApproved: true,
      githubApprovalRef: 'FIXTURE', webApprovalRef: 'FIXTURE',
    };
  }));
  await writeFile(join(temp, 'src/content/media/registry.json'), JSON.stringify({ schemaVersion: 1, items }));

  const scenarios = {
    'fixture-announced': {
      status: 'announced', steamUrl: steamFixture, releaseDate: '2099-06-15',
      demoUrl: demoFixture, demoApproved: true, heroAsset: 'fixture-concept', gallery: items.map(({ id }) => id),
    },
    'fixture-released': { status: 'released', steamUrl: steamFixture, releaseDate: '2000-01-01' },
    'fixture-sale': { status: 'on_sale', steamUrl: steamFixture },
    'fixture-no-link': { status: 'announced' },
    'fixture-draft': {
      publication: 'draft', steamUrl: steamFixture, releaseDate: '2099-06-15',
      demoUrl: 'https://play.lateed-games.com/fixture-draft/', demoApproved: true,
    },
  };
  for (const lang of languages) {
    const { title, storyHeading, story, feature, news } = fixtureCopy[lang];
    const seo = { title, description: story };
    for (const [slug, scenario] of Object.entries(scenarios)) {
      const game = markdown({
        schemaVersion: 1, publication: 'ready', webApprovalRef: 'FIXTURE', sortOrder: 100,
        status: 'announced', platformLabelCode: 'steam', theme: 'brand', gallery: [],
        title, genre: feature, summary: story, storyHeading, seo,
        features: [{ title: feature, description: story, assetId: 'fixture-illustration' }],
        ...scenario,
      }, `**${story}**`);
      await writeFile(join(temp, 'src/content/games', lang, `${slug}.md`), game);
    }

    const posts = join(temp, 'src/content/posts', lang);
    await mkdir(posts, { recursive: true });
    await writeFile(join(posts, 'fixture-news.md'), markdown({
      schemaVersion: 1, publication: 'draft', localeReady: true, type: 'devlog',
      important: false, gameSlug: 'fixture-announced', title: news, excerpt: story, seo,
    }, story));
  }

  await exec(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: temp,
    env: { ...process.env, SITE_BUILD_MODE: 'preview', SITE_BUILD_DATE: '2050-01-01', ASTRO_TELEMETRY_DISABLED: '1' },
  });
}
