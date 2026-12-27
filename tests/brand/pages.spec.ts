import { expect, test } from '@playwright/test';
import { languages, messages } from '../../src/i18n/index.ts';

for (const lang of languages) {
  const ui = messages[lang];

  test(`${lang}: brand pages reflow and link to the same language`, async ({ page, request }) => {
    for (const path of [`/${lang}/`, `/${lang}/games/`]) {
      await page.goto(path);
      const isHome = path === `/${lang}/`;
      const brand = page.locator('.brand-page');
      await expect(brand.getByRole('heading', { level: 1, name: isHome ? 'LATEED GAMES' : ui.games })).toBeVisible();

      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBe(width);
        if (isHome) {
          const introduction = await brand.locator('.brand-introduction').boundingBox();
          const logo = await brand.locator('.brand-logo').boundingBox();
          expect(introduction).not.toBeNull();
          expect(logo).not.toBeNull();
          if (introduction && logo) {
            if (width < 768) expect(logo.y).toBeGreaterThan(introduction.y + introduction.height);
            else expect(logo.x).toBeGreaterThan(introduction.x + introduction.width);
          }
          const gamesLink = await brand.getByRole('link', { name: ui.allGames }).boundingBox();
          const newsHeading = await brand.getByRole('heading', { name: ui.news, exact: true }).boundingBox();
          expect(gamesLink).not.toBeNull();
          expect(newsHeading).not.toBeNull();
          if (gamesLink && newsHeading) {
            expect(newsHeading.y).toBeGreaterThan(gamesLink.y + gamesLink.height);
          }
        }
      }

      const links = await brand.getByRole('link').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('href'))
      );
      expect(links.length).toBeGreaterThan(0);
      for (const target of new Set(links)) {
        expect(target).toMatch(new RegExp(`^/${lang}/(?:[^/]+/)*$`));
        const response = await request.get(target!, { maxRedirects: 0 });
        try {
          expect(response.status(), target!).toBe(200);
        } finally {
          await response.dispose();
        }
      }

      if (isHome) {
        await expect(brand.getByRole('link', { name: ui.allGames })).toHaveAttribute('href', `/${lang}/games/`);
        await expect(brand.getByRole('link', { name: ui.news })).toHaveAttribute('href', `/${lang}/news/`);
        await brand.getByRole('link', { name: ui.support }).click();
        await expect(page).toHaveURL(new RegExp(`/${lang}/support/$`));
      } else {
        await expect(brand.getByRole('link', { name: ui.home })).toHaveAttribute('href', `/${lang}/`);
      }
    }
  });
}
