import { expect, test } from '@playwright/test';
import { preview } from 'astro';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNewsFixture } from './fixtures';

function useNewsFixture(populated: boolean) {
  let dir: string;
  let server: Awaited<ReturnType<typeof preview>> | undefined;

  test.beforeAll(async () => {
    test.setTimeout(60_000);
    dir = await mkdtemp(join(tmpdir(), 'web-008b-news-'));
    await buildNewsFixture(dir, populated);
    server = await preview({ root: dir, server: { host: '127.0.0.1', port: 0 } });
  });

  test.afterAll(async () => {
    await server?.stop();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  return (path: string) => `http://127.0.0.1:${server!.port}${path}`;
}

test.describe('News with sample articles', () => {
  const url = useNewsFixture(true);

  test('sorts both locales by date and slug and filters all three categories', async ({ page }) => {
    await page.goto(url('/ja/news/'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('お知らせ');
    const titles = page.locator('.news-items h2');
    await expect(titles).toHaveText([
      'テスト記事：お知らせ',
      'テスト記事：制作中の作品のアップデート',
      'テスト記事：開発日誌 A',
      'テスト記事：開発日誌 B',
    ]);
    await expect(page.locator('.news-items time').first()).toHaveAttribute('datetime', '2026-06-17');

    const filters = page.getByRole('group', { name: 'カテゴリで絞り込む' });
    await filters.getByText('開発日誌', { exact: true }).click();
    await expect(filters.getByRole('radio', { name: '開発日誌' })).toBeChecked();
    await expect(titles.filter({ visible: true })).toHaveText(['テスト記事：開発日誌 A', 'テスト記事：開発日誌 B']);
    await page.keyboard.press('ArrowRight');
    await expect(filters.getByRole('radio', { name: 'アップデート' })).toBeChecked();
    await expect(titles.filter({ visible: true })).toHaveText(['テスト記事：制作中の作品のアップデート']);
    await filters.getByText('お知らせ', { exact: true }).click();
    await expect(titles.filter({ visible: true })).toHaveText(['テスト記事：お知らせ']);
    await filters.getByText('すべて', { exact: true }).click();
    await expect(titles.filter({ visible: true })).toHaveCount(4);

    await page.getByRole('link', { name: 'English' }).click();
    await expect(page).toHaveURL(url('/en/news/'));
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(titles).toHaveText([
      'Test article: A development update for the upcoming game',
      'Test article: Development log A',
      'Test article: Development log B',
    ]);
    await page.getByRole('group', { name: 'Filter by category' }).getByText('Announcement', { exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('There are no articles in this category yet.');
    await expect(titles.filter({ visible: true })).toHaveCount(0);
    await page.getByRole('group', { name: 'Filter by category' }).getByText('All', { exact: true }).click();
    await expect(page.getByRole('status')).toBeEmpty();
    await expect(titles.filter({ visible: true })).toHaveCount(3);
  });

  test('opens local articles, related games and posts on desktop and mobile', async ({ page }) => {
    for (const [lang, width] of [['ja', 1440], ['en', 320]] as const) {
      await page.setViewportSize({ width, height: 820 });
      await page.goto(url(`/${lang}/news/`));
      expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBe(width);
      await page.locator('.news-items h2 a[href$="/fixture-update/"]').click();
      await expect(page).toHaveURL(url(`/${lang}/news/fixture-update/`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.locator('article time')).toHaveCount(4);
      await expect(page.locator('article header time[datetime="2026-06-16"]')).toBeVisible();
      await expect(page.locator('article figure img')).toHaveJSProperty('naturalWidth', 960);
      await expect(page.locator('article figure figcaption')).toContainText(lang === 'ja' ? '開発イメージ' : 'Development concept');
      await expect(page.getByRole('heading', { name: lang === 'ja' ? '確認項目' : 'What to check' })).toBeVisible();
      expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBe(width);

      await expect(page.locator('.news-article-game')).toContainText(lang === 'ja' ? 'テスト作品' : 'Fixture game');
      const game = page.getByRole('link', { name: lang === 'ja' ? '作品を見る' : 'View game', exact: true });
      await game.click();
      await expect(page).toHaveURL(url(`/${lang}/games/the-last-world/`));
      await page.goBack();
      const related = page.locator('[aria-labelledby="related-news-heading"]');
      await expect(related.getByRole('link')).toHaveCount(2);
      await related.getByRole('link').first().click();
      await expect(page).toHaveURL(url(`/${lang}/news/fixture-first-devlog/`));
      await expect(page.locator('article figure')).toHaveCount(0);
      await page.locator('article .prose-body a').click();
      await expect(page).toHaveURL(url(`/${lang}/`));
      await page.goBack();
      await page.getByRole('main').getByRole('link', { name: lang === 'ja' ? 'お知らせ一覧へ' : 'Back to news' }).click();
      await expect(page).toHaveURL(url(`/${lang}/news/`));
    }
    await page.goto(url('/en/news/fixture-update/'));
    await page.getByRole('link', { name: '日本語' }).click();
    await expect(page).toHaveURL(url('/ja/news/fixture-update/'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('テスト記事：制作中の作品のアップデート');
  });

  test('shows the untranslated notice with source and list links and no indexable SEO', async ({ page }) => {
    await page.goto(url('/ja/news/fixture-announcement/'));
    await expect(page.locator('aside')).toHaveCount(0);
    await page.getByRole('link', { name: 'English' }).click();
    await expect(page).toHaveURL(url('/en/news/fixture-announcement/'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This article is not available in English yet');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('head link[rel="canonical"], head link[rel="alternate"], head meta[property^="og:"]')).toHaveCount(0);
    await expect(page.locator('article')).toHaveCount(0);
    const source = page.getByRole('link', { name: 'Read in the original language' });
    await expect(source).toHaveAttribute('hreflang', 'ja');
    await source.click();
    await expect(page).toHaveURL(url('/ja/news/fixture-announcement/'));
    await page.goBack();
    await page.getByRole('link', { name: 'Back to news' }).click();
    await expect(page).toHaveURL(url('/en/news/'));
    await expect(page.getByRole('main').getByRole('link', { name: /announcement/i })).toHaveCount(0);
  });

  test('provides article links with JavaScript disabled', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.goto(url('/en/news/'));
      await expect(page.getByRole('group', { name: 'Filter by category' })).toHaveCount(0);
      await page.getByRole('link', { name: 'Test article: A development update for the upcoming game' }).click();
      await expect(page).toHaveURL(url('/en/news/fixture-update/'));
    } finally {
      await context.close();
    }
  });
});

test.describe('News without articles', () => {
  const url = useNewsFixture(false);

  test('shows the localized empty state and keeps navigation usable', async ({ page }) => {
    for (const [lang, message] of [['ja', 'お知らせは準備中です。'], ['en', 'News is coming soon.']] as const) {
      expect((await page.goto(url(`/${lang}/news/`)))?.status()).toBe(200);
      await expect(page.getByText(message)).toBeVisible();
      await expect(page.locator('.news-items')).toHaveCount(0);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
      expect((await page.goto(url(`/${lang}/news/fixture-update/`)))?.status()).toBe(404);
    }
  });
});
