import { sourceGames } from '../fixtures/site-source.ts';
import { expect, test } from '@playwright/test';

test('W7-U02 prioritizes an explicit language and tolerates denied storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US'] });
  });
  await page.goto('/');
  await expect(page.getByText('Preferred language')).toBeVisible();
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL(/\/ja\/$/);
  await page.goto('/');
  await expect(page.getByText('優先言語')).toBeVisible();
  await page.goto('/en/news/');
  await expect(page).toHaveURL(/\/en\/news\/$/);

  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('Storage is unavailable'); } });
  });
  await page.goto('/');
  await expect(page.getByText('Preferred language')).toBeVisible();
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL(/\/ja\/$/);
});

test('W7-U02/U03 menu navigation works on a phone without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 720 } });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('link', { name: 'English' }).click();
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await nav.getByRole('link', { name: 'Support' }).click();
    await expect(page).toHaveURL(/\/en\/support\/$/);
    await page.getByRole('link', { name: '日本語' }).click();
    await expect(page).toHaveURL(/\/ja\/support\/$/);
  } finally {
    await context.close();
  }
});

test('W7-U03 mobile menu opens by keyboard and restores focus on Escape and outside click', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { slug, game } = sourceGames('en')[0]!;
  await page.goto(`/en/games/${slug}/`);
  const menu = page.getByRole('button', { name: 'Menu' });
  const nav = page.locator('#main-navigation');
  await expect(menu).toHaveAttribute('aria-controls', 'main-navigation');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();
  await menu.focus();
  await menu.press('Enter');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Games' })).toBeFocused();
  await expect(nav.getByRole('link', { name: 'Games' })).toHaveAttribute('aria-current', 'location');
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.click();
  await page.locator('h1').click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Footer navigation' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumbs' }).locator('[aria-current="page"]')).toHaveText(game.title);
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.focus();
  await skip.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});

for (const width of [320, 390, 768, 1024, 1280, 1440]) {
  test(`W7-U04 Japanese and English layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const lang of ['ja', 'en'] as const) {
      await page.goto(`/${lang}/games/${sourceGames(lang)[0]!.slug}/`);
      const toggle = page.locator('[data-menu-toggle]');
      if (width < 768) await toggle.click();
      const header = page.locator('header');
      const nav = header.locator('nav');
      await expect(nav).toBeVisible();
      await nav.locator('a').last().evaluate((link) => {
        link.textContent = 'Additional information and accessibility support for a longer translated label';
      });
      const bounds = await header.locator('a:visible, button:visible').evaluateAll((nodes) =>
        nodes.map((element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        }));
      expect(bounds.length).toBeGreaterThanOrEqual(5);
      for (const [index, a] of bounds.entries()) {
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.right).toBeLessThanOrEqual(width);
        for (const b of bounds.slice(index + 1)) {
          expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
        }
      }
      expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBe(width);
    }
  });
}

test('W7-U05 unknown languages and slugs return the bilingual 404', async ({ page }) => {
  for (const path of ['/es/', '/en/games/unknown-entry/', '/ja/news/unknown-entry/']) {
    expect((await page.goto(path))?.status()).toBe(404);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.getByRole('link', { name: '日本語' })).toHaveAttribute('href', '/ja/');
    await expect(page.getByRole('link', { name: 'English' })).toHaveAttribute('href', '/en/');
  }
});
