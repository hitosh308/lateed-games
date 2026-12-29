import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { sourceGames, sourceSettings } from './fixtures/site-source.ts';
import { access, readFile } from 'node:fs/promises';
import { parseFrontmatter } from 'astro/markdown';
import { legalSchema, settingsSchema } from '../src/lib/content/schema.ts';
import { expect, test } from '@playwright/test';
import { alternateLanguage, languages, messages, type Language } from '../src/i18n/index.ts';

const pages: { path: string; file: string; lang: Language; heading: string; status?: number }[] = [
  { path: '/', file: 'index.html', lang: 'ja', heading: 'LATEED GAMES' },
  { path: '/ja/', file: 'ja/index.html', lang: 'ja', heading: 'LATEED GAMES' },
  { path: '/en/', file: 'en/index.html', lang: 'en', heading: 'LATEED GAMES' },
  { path: '/ja/games/', file: 'ja/games/index.html', lang: 'ja', heading: '作品' },
  { path: '/en/games/', file: 'en/games/index.html', lang: 'en', heading: 'Games' },
  { path: '/ja/news/', file: 'ja/news/index.html', lang: 'ja', heading: 'お知らせ' },
  { path: '/en/news/', file: 'en/news/index.html', lang: 'en', heading: 'News' },
  { path: '/ja/support/', file: 'ja/support/index.html', lang: 'ja', heading: 'サポート' },
  { path: '/en/support/', file: 'en/support/index.html', lang: 'en', heading: 'Support' },
  { path: '/ja/privacy/', file: 'ja/privacy/index.html', lang: 'ja', heading: 'プライバシー' },
  { path: '/en/privacy/', file: 'en/privacy/index.html', lang: 'en', heading: 'Privacy' },
  ...languages.flatMap((lang) => sourceGames(lang).map(({ slug, game }) => ({
    path: `/${lang}/games/${slug}/`, file: `${lang}/games/${slug}/index.html`, lang, heading: game.title,
  }))),
  {
    path: '/missing-web-001a/',
    file: '404.html',
    lang: 'ja',
    heading: 'ページが見つかりません',
    status: 404,
  },
];

async function readyPrivacy(lang: Language) {
  const source = await readFile(new URL(`../src/content/legal/${lang}/privacy.md`, import.meta.url), 'utf8')
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
  if (source === undefined) return undefined;
  const record = legalSchema.parse(parseFrontmatter(source).frontmatter);
  return record.publication === 'ready' ? record : undefined;
}

for (const { path, file, lang, heading, status = 200 } of pages) {
  test(`${file} is generated, rendered, and linked correctly`, async ({ page, request }) => {
    await access(new URL(`../dist/${file}`, import.meta.url));

    const response = await page.goto(path);
    expect(response?.status()).toBe(status);
    if (status === 200) expect(response?.headers()['x-robots-tag']).toBe('noindex');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('head meta[property^="og:"]')).toHaveCount(0);
    await expect(page.locator('head meta[name="description"]')).toHaveAttribute('content', /\S/);
    const ui = messages[lang];
    const section = path.split('/')[2];
    const privacy = section === 'privacy' ? await readyPrivacy(lang) : undefined;
    const game = sourceGames(lang).find(({ slug }) => path === `/${lang}/games/${slug}/`)?.game;
    const title = game?.seo.title ?? privacy?.seo.title ?? (status === 404 ? ui.notFound
      : path === '/' ? ui.languageSelectionTitle
      : section === '' ? ui.home
      : ui[section as 'games' | 'news' | 'support' | 'privacy']);
    if (privacy) expect(privacy.seo.title).not.toMatch(/\| LATEED GAMES$/);
    await expect(page).toHaveTitle(title === 'LATEED GAMES' ? title : `${title} | LATEED GAMES`);
    if (status === 200 && path !== '/') {
      const other = alternateLanguage[lang];
      const languageSwitch = page.locator('.language-switch');
      await expect(languageSwitch).toHaveAttribute('href', path.replace(`/${lang}/`, `/${other}/`));
      await expect(languageSwitch).toHaveAttribute('lang', other);
      await expect(languageSwitch).toHaveAttribute('hreflang', other);
    }
    await expect(page.locator('link[rel="canonical"], link[rel="alternate"]')).toHaveCount(0);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('heading', { level: 1, name: privacy?.title ?? heading, exact: privacy !== undefined })).toBeVisible();
    if (game) await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', game.seo.description);
    if (privacy) {
      await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', privacy.seo.description);
      await expect(page.locator('.privacy-body')).toBeVisible();
      await expect(page.locator('.privacy-page header time')).toHaveAttribute('datetime', privacy.revisedDate);
    }
    if (section === 'support') {
      const settings = settingsSchema.parse(JSON.parse(await readFile(
        new URL('../src/content/settings/site.json', import.meta.url), 'utf8'
      )));
      const contact = settings.contact;
      if (contact.state === 'available') {
        const [mailbox, domain] = contact.email.split('@');
        const link = page.locator('.support-contact .support-action');
        await expect(link).toHaveText(contact.email);
        await expect(link).toHaveAttribute('href', `mailto:${encodeURIComponent(mailbox)}@${domain}`);
      } else {
        await expect(page.locator('.support-contact a[href^="mailto:"]')).toHaveCount(0);
      }
    }
    const placeholder = lang === 'ja' ? '開発用の仮ページ' : 'Development placeholder';
    await expect(page.getByText(placeholder, { exact: true })).toBeVisible();

    const urls = await page.locator('a[href]').evaluateAll((links) =>
      links.filter((link) => !link.getAttribute('href')?.startsWith('#'))
        .map((link) => (link as HTMLAnchorElement).href)
    );

    const origin = new URL(page.url()).origin;
    const internalPaths = new Set(
      urls.map((url) => new URL(url))
        .filter((url) => url.origin === origin || url.origin === 'https://lateed-games.com')
        .map((url) => url.pathname + url.search)
    );

    expect(internalPaths.size).toBeGreaterThan(0);
    for (const target of internalPaths) {
      const linkResponse = await request.get(target, { maxRedirects: 0 });
      try {
        expect(linkResponse.status(), `Broken link from ${path} to ${target}`).toBe(200);
      } finally {
        await linkResponse.dispose();
      }
    }
  });
}

test('visitors can choose Japanese and switch the game page to English on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL(/\/ja\/$/);

  const featured = sourceGames('ja').find(({ slug }) => slug === sourceSettings.featuredGameSlug) ?? sourceGames('ja')[0]!;
  await page.locator(`.brand-highlight a[href="/ja/games/${featured.slug}/"]`).click();
  await expect(page).toHaveURL(new RegExp(`/ja/games/${featured.slug}/$`));

  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(new RegExp(`/en/games/${featured.slug}/$`));
  const english = sourceGames('en').find(({ slug }) => slug === featured.slug)!;
  await expect(page.locator('.game-hero .intro-copy')).toHaveText(english.game.summary);
  const renderer = await createSatteriMarkdownProcessor({ syntaxHighlight: false });
  const expected = await renderer.render(english.body);
  const expectedStory = await page.evaluate((html) =>
    new DOMParser().parseFromString(html, 'text/html').body.textContent, expected.code);
  await expect(page.locator('.prose-body')).toHaveText(expectedStory);

  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '30px');
  expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBe(390);
});

test('preview robots blocks crawling and no sitemap is generated', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n');
  await expect(access(new URL('../dist/sitemap.xml', import.meta.url))).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await request.get('/sitemap.xml')).status()).toBe(404);
});
