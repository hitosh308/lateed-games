import { expect, test } from '@playwright/test';
import { brandLabels } from '../../src/components/brand/labels.ts';
import { languages, messages } from '../../src/i18n/index.ts';

import { sourceGames, sourceMedia, sourceSettings } from '../fixtures/site-source.ts';
import { trailerRegistrations } from '../../src/components/game/trailer-registrations.ts';

for (const lang of languages) {
  const ui = messages[lang];
  const labels = brandLabels[lang];

  test(`${lang}: brand pages reflow and link to the same language`, async ({ page, request }) => {
    for (const path of [`/${lang}/`, `/${lang}/games/`]) {
      await page.goto(path);
      const isHome = path === `/${lang}/`;
      const brand = page.locator('.brand-page');
      await expect(brand.getByRole('heading', {
        level: 1, name: isHome ? 'LATEED GAMES' : labels.gamesTitle, exact: true,
      })).toBeVisible();

      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBe(width);
        if (isHome) {
          const introduction = await brand.locator('.brand-introduction').boundingBox();
          const logo = await brand.locator('.brand-logo').boundingBox();
          expect(introduction).not.toBeNull();
          expect(logo).not.toBeNull();
          if (introduction && logo) {
            if (width < 768) expect(introduction.y).toBeGreaterThan(logo.y + logo.height);
            else expect(introduction.x).toBeGreaterThan(logo.x + logo.width);
          }
          const featured = await brand.locator('.brand-highlight').boundingBox();
          const newsHeading = await brand.getByRole('heading', { name: ui.news, exact: true }).boundingBox();
          expect(featured).not.toBeNull();
          expect(newsHeading).not.toBeNull();
          if (featured && newsHeading) {
            expect(newsHeading.y).toBeGreaterThan(featured.y + featured.height);
          }
        }
        const card = brand.getByRole('article').first();
        if (await card.count()) {
          const media = await card.locator('.brand-game-media').boundingBox();
          const details = await card.locator('.brand-game-details').boundingBox();
          expect(media).not.toBeNull();
          expect(details).not.toBeNull();
          if (media && details) {
            if (width < 768) expect(details.y).toBeGreaterThanOrEqual(media.y + media.height);
            else expect(details.x).toBeGreaterThanOrEqual(media.x + media.width);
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

      const games = sourceGames(lang);
      const featured = games.find(({ slug }) => slug === sourceSettings.featuredGameSlug) ?? games[0];
      const cards = brand.locator(isHome ? '.brand-game-featured' : '.brand-gallery article');
      const expected = isHome ? featured ? [featured] : [] : games;
      await expect(cards).toHaveCount(expected.length);
      for (const [index, { slug, game }] of expected.entries()) {
        const card = cards.nth(index);
        await expect(card.getByRole('heading', { name: game.title, exact: true })).toBeVisible();
        await expect(card.locator(`a[href="/${lang}/games/${slug}/"]`).first()).toBeVisible();
        const image = sourceMedia(game.heroAsset);
        const artwork = card.locator('.brand-game-media img').first();
        if (image) {
          await expect(artwork).toHaveAttribute('src', image.path);
          await expect(artwork).toHaveJSProperty('naturalWidth', image.width);
        } else {
          await expect(card.locator('.brand-game-media').getByText(ui.imagePending)).toBeVisible();
        }
      }
      const registration = Object.entries(trailerRegistrations).find(([slug]) => slug === featured?.slug)?.[1];
      const trailer = isHome ? registration : undefined;
      const players = brand.locator('[data-trailer-player]');
      await expect(players).toHaveCount(trailer ? 1 : 0);
      if (trailer) {
        await expect(players.locator('video')).toHaveAttribute('data-src', trailer.src);
        await expect(players.locator('track[default]')).toHaveCount(lang === 'en' ? 1 : 0);
        if (lang === 'en') await expect(players.locator('track[default]')).toHaveAttribute('srclang', 'en');
      }
      if (isHome) {
        await expect(brand.locator('.brand-introduction')).toContainText(sourceSettings.brandIntro[lang]);
        await expect(brand.getByRole('link', { name: ui.allGames })).toHaveAttribute('href', `/${lang}/games/`);
        await expect(brand.getByRole('link', { name: labels.allNews })).toHaveAttribute('href', `/${lang}/news/`);
        await brand.getByRole('link', { name: labels.viewSupport }).click();
        await expect(page).toHaveURL(new RegExp(`/${lang}/support/$`));
      } else {
        await expect(brand.getByRole('link', { name: ui.home })).toHaveAttribute('href', `/${lang}/`);
      }
    }
  });
}
