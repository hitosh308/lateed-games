import { expect, test } from '@playwright/test';
import { preview } from 'astro';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSupportFixture } from './fixtures';

function useSupportFixture(populated: boolean) {
  let dir: string;
  let server: Awaited<ReturnType<typeof preview>> | undefined;

  test.beforeAll(async () => {
    test.setTimeout(60_000);
    dir = await mkdtemp(join(tmpdir(), 'web-008c-support-'));
    await buildSupportFixture(dir, populated);
    server = await preview({ root: dir, server: { host: '127.0.0.1', port: 0 } });
  });

  test.afterAll(async () => {
    await server?.stop();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  return (path: string) => `http://127.0.0.1:${server!.port}${path}`;
}

const locales = [
  {
    lang: 'ja',
    support: 'サポート',
    privacy: 'プライバシー',
    emptyFaq: 'よくある質問は準備中です。',
    emptyContact: 'お問い合わせ窓口は準備中です。',
    emptyPrivacy: 'プライバシー情報は準備中です。',
    privacyTitle: '表示確認用のプライバシー情報',
    privacyHeading: '表示確認用の見出し',
    general: 'サイト・共通',
    gameLink: '作品ページを見る',
  },
  {
    lang: 'en',
    support: 'Support',
    privacy: 'Privacy',
    emptyFaq: 'Frequently asked questions are coming soon.',
    emptyContact: 'Contact information is coming soon.',
    emptyPrivacy: 'Privacy information is coming soon.',
    privacyTitle: 'Privacy layout fixture',
    privacyHeading: 'Sample section',
    general: 'General',
    gameLink: 'View the game page',
  },
] as const;

const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }] as const;

test.describe('Support and privacy without approved data', () => {
  const url = useSupportFixture(false);

  for (const { lang, support, privacy, emptyFaq, emptyContact, emptyPrivacy, privacyTitle } of locales) {
    test(`${lang}: shows empty FAQ, contact and privacy states at both widths`, async ({ page }) => {
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.goto(url(`/${lang}/support/`));
        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(support);
        await expect(main.getByText(emptyFaq, { exact: true })).toBeVisible();
        await expect(main.getByText(emptyContact, { exact: true })).toBeVisible();
        await expect(main.locator('details, a[href^="mailto:"], form')).toHaveCount(0);
        await expect(main.locator(`a[href="/${lang}/news/"]`)).toBeVisible();
        await expect(page.locator('html')).toHaveJSProperty('scrollWidth', viewport.width);

        await main.getByRole('link', { name: privacy, exact: true }).click();
        await expect(page).toHaveURL(url(`/${lang}/privacy/`));
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(privacy);
        await expect(main.getByText(emptyPrivacy, { exact: true })).toBeVisible();
        await expect(main.getByText(privacyTitle)).toHaveCount(0);
        await expect(main.locator('time')).toHaveCount(0);
        await expect(page.locator('html')).toHaveJSProperty('scrollWidth', viewport.width);

        const alternate = lang === 'ja' ? 'en' : 'ja';
        await page.locator(`header a[href="/${alternate}/privacy/"]`).click();
        await expect(page).toHaveURL(url(`/${alternate}/privacy/`));
        await expect(page.locator('html')).toHaveAttribute('lang', alternate);
        await main.locator(`a[href="/${alternate}/support/"]`).click();
        await expect(page).toHaveURL(url(`/${alternate}/support/`));
      }
    });
  }
});

test.describe('Support and privacy with isolated sample data', () => {
  test.use({ javaScriptEnabled: false });
  const url = useSupportFixture(true);

  for (const { lang, privacy, privacyTitle, privacyHeading, general, gameLink, emptyContact, emptyPrivacy } of locales) {
    test(`${lang}: groups FAQ, opens answers and shows the approved contact and Markdown`, async ({ page }) => {
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.goto(url(`/${lang}/support/`));
        const main = page.getByRole('main');
        const gameTitle = lang === 'ja' ? 'THE LAST WORLD ― 終焉の彼方 ―' : 'THE LAST WORLD';
        await expect(main.getByRole('heading', { level: 3 })).toHaveText([gameTitle, general]);
        const questions = main.locator('details summary');
        await expect(questions).toHaveText(lang === 'ja' ? [
          '表示確認用：作品の情報はどこにありますか？',
          '表示確認用：体験版の情報はどこにありますか？',
          '表示確認用：サイトの更新はどこで確認できますか？',
        ] : [
          'Fixture: Where can I find game information?',
          'Fixture: Where can I find demo information?',
          'Fixture: Where can I see site updates?',
        ]);
        await expect(main.getByRole('link', { name: gameLink })).toHaveAttribute('href', `/${lang}/games/the-last-world/`);
        const demoQuestion = questions.nth(1);
        const demoFaq = main.locator('details').nth(1);
        await expect(demoFaq).toHaveJSProperty('open', false);
        await demoQuestion.focus();
        await demoQuestion.press('Enter');
        await expect(demoFaq).toHaveJSProperty('open', true);
        await demoQuestion.press('Space');
        await expect(demoFaq).toHaveJSProperty('open', false);

        await expect(main.getByRole('link', { name: 'support+fixture@example.test' }))
          .toHaveAttribute('href', 'mailto:support%2Bfixture@example.test');
        await expect(main.getByText(emptyContact)).toHaveCount(0);
        await expect(main.locator('form')).toHaveCount(0);
        await expect(page.locator('html')).toHaveJSProperty('scrollWidth', viewport.width);

        await main.getByRole('link', { name: privacy, exact: true }).click();
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(privacyTitle);
        await expect(main.getByRole('heading', { level: 2 })).toHaveText(privacyHeading);
        await expect(main.locator('strong')).toBeVisible();
        await expect(main.locator('time')).toHaveAttribute('datetime', '2026-06-18');
        await expect(main.getByText(emptyPrivacy)).toHaveCount(0);
        await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', 'noindex');
        await expect(page.locator('html')).toHaveJSProperty('scrollWidth', viewport.width);
      }
    });
  }
});
