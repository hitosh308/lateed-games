import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { stringify } from 'yaml';
import { languages } from '../../src/i18n/index.ts';
import { fixtureInput, gamePair, postFile, releaseOptions } from '../fixtures/foundation.ts';
import { linkFixturePackages } from '../fixtures/isolated-modules.ts';

const exec = promisify(execFile);
const origin = 'https://lateed-games.com';
const homeAlternates = [
  ['ja', origin + '/ja/'], ['en', origin + '/en/'], ['x-default', origin + '/'],
];

test('WEB-011 release fixture generates only the public canonical URLs', async ({ page }) => {
  test.setTimeout(90_000);
  const root = process.cwd();
  const temp = await mkdtemp(join(tmpdir(), 'web011-seo-'));
  const build = () => exec(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: temp,
    env: { ...process.env, SITE_BUILD_MODE: 'release', SITE_BUILD_DATE: releaseOptions.today, ASTRO_TELEMETRY_DISABLED: '1' },
  });
  const dist = join(temp, 'dist');
  const xml = join(dist, 'sitemap.xml');

  try {
    await Promise.all([
      ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
        cp(join(root, path), join(temp, path), { recursive: true })),
      linkFixturePackages(root, temp),
    ]);
    await expect(build()).rejects.toThrow('Release is closed');
    // Open the gate solely in the disposable checkout. All other build checks still run.
    const config = join(temp, 'astro.config.mjs');
    const source = await readFile(config, 'utf8');
    await writeFile(config, source.replace('        requirePreview(readBuildOptions().mode);\n', ''));

    const input = fixtureInput();
    const records = [
      ...input.legal,
      ...input.posts,
      postFile('ja', 'english-only', { localeReady: false }),
      postFile('ja', 'japanese-only'),
      postFile('en', 'draft-future', { publication: 'draft', publishDate: '2099-06-01' }),
      ...gamePair('draft-game', { publication: 'draft' }),
      postFile('en', 'future', { publishDate: '2099-06-01' }),
    ];
    await Promise.all(records.map(async ({ path, data, body }) => {
      const file = join(temp, 'src/content', path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `---\n${stringify(data, { defaultStringType: 'QUOTE_DOUBLE' })}---\n\n${body}\n`);
    }));

    await expect(build()).rejects.toThrow('[publishDate]: future publication dates are not supported');
    await expect(access(xml)).rejects.toMatchObject({ code: 'ENOENT' });
    await rm(join(temp, 'src/content/posts/en/future.md'));
    await build();

    expect(await readFile(join(dist, 'robots.txt'), 'utf8')).toBe(
      `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`,
    );
    const sharedPaths = ['', 'games/', 'news/', 'support/', 'privacy/', 'games/the-last-world/', 'news/paired/'];
    const publicPaths = [
      '/', ...languages.flatMap((lang) => sharedPaths.map((path) => `/${lang}/${path}`)),
      '/en/news/english-only/', '/ja/news/japanese-only/',
    ];
    const sitemap = await page.evaluate((source) => {
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      return {
        root: doc.documentElement.localName,
        namespace: doc.documentElement.namespaceURI,
        urls: Array.from(doc.querySelectorAll('urlset > url > loc'), (item) => item.textContent),
      };
    }, await readFile(xml, 'utf8'));
    expect(sitemap).toEqual({
      root: 'urlset',
      namespace: 'http://www.sitemaps.org/schemas/sitemap/0.9',
      urls: expect.arrayContaining(publicPaths.map((path) => origin + path)),
    });
    expect(sitemap.urls).toHaveLength(publicPaths.length);

    const nonCanonical = ['/404.html', '/ja/news/english-only/', '/en/news/japanese-only/'];
    const publishedHtml = new Set([...publicPaths, ...nonCanonical]);
    for (const path of publishedHtml) {
      const html = await readFile(path.endsWith('/') ? join(dist, path, 'index.html') : join(dist, path), 'utf8');
      const info = await page.evaluate(({ html, url }) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const attr = (selector: string, name: string) => doc.querySelector(selector)?.getAttribute(name) ?? null;
        const anchors = Array.from(doc.querySelectorAll('a[href]'), (a) => {
          const href = a.getAttribute('href')!;
          const target = new URL(href, url);
          return target.origin === new URL(url).origin && !href.startsWith('#') ? target.pathname : null;
        });
        return {
          lang: doc.documentElement.lang,
          headings: [...doc.querySelectorAll('h1')].map((h1) => h1.textContent?.trim()),
          title: doc.title,
          description: attr('meta[name="description"]', 'content'),
          robots: attr('meta[name="robots"]', 'content'),
          canonicals: [...doc.querySelectorAll('link[rel="canonical"]')].map((link) => link.getAttribute('href')),
          alternates: [...doc.querySelectorAll('link[rel="alternate"]')].map((link) =>
            [link.getAttribute('hreflang'), link.getAttribute('href')]),
          og: Object.fromEntries([...doc.querySelectorAll('meta[property^="og:"]')].map((meta) =>
            [meta.getAttribute('property'), meta.getAttribute('content')])),
          switchPath: attr('.language-switch', 'href'),
          links: anchors.filter((path) => path !== null),
        };
      }, { html, url: origin + path });
      const lang = path.startsWith('/en/') ? 'en' : 'ja';
      const other = lang === 'ja' ? 'en' : 'ja';
      const pairedPath = path.replace(`/${lang}/`, `/${other}/`);
      const localPath = path.slice(4);
      expect(info.lang, path).toBe(lang);
      expect(info.headings, path).toEqual([expect.stringMatching(/\S/)]);
      expect(info.title, path).toMatch(/\S/);
      expect(info.description, path).toMatch(/\S/);
      for (const link of new Set(info.links)) {
        if (link.endsWith('/')) {
          expect(publishedHtml.has(link), `Internal link from ${path} to ${link}`).toBe(true);
        } else {
          expect((await stat(join(dist, link))).isFile(), `Internal asset from ${path} to ${link}`).toBe(true);
        }
      }
      if (path.startsWith('/ja/') || path.startsWith('/en/')) expect(info.switchPath, path).toBe(pairedPath);

      if (nonCanonical.includes(path)) {
        expect(info, path).toMatchObject({ robots: 'noindex', canonicals: [], alternates: [], og: {} });
        continue;
      }
      const game = localPath === 'games/the-last-world/';
      const post = localPath.startsWith('news/') && localPath !== 'news/';
      const image = game ? '/media/the-last-world/black-ship.jpg' : '/media/brand/brand-logo-navy.png';
      const alternates = ['/', '/ja/', '/en/'].includes(path) ? homeAlternates
        : sharedPaths.includes(localPath) ? languages.map((code) => [code, `${origin}/${code}/${localPath}`]) : [];
      expect(info, path).toMatchObject({
        robots: null,
        canonicals: [origin + path],
        alternates,
        og: {
          'og:title': info.title,
          'og:description': info.description,
          'og:type': post ? 'article' : 'website',
          'og:site_name': 'LATEED GAMES',
          'og:url': origin + path,
          'og:image': origin + image,
          'og:image:alt': expect.stringMatching(/\S/),
          'og:image:width': game ? '1672' : '1700',
          'og:image:height': game ? '941' : '1050',
        },
      });
      await access(join(dist, image));
    }
    for (const lang of languages) {
      expect(await readFile(join(dist, lang, 'news/index.html'), 'utf8'))
        .not.toContain(lang === 'en' ? '/en/news/japanese-only/' : '/ja/news/english-only/');
      for (const path of ['news/draft-future', 'news/future', 'games/draft-game']) {
        await expect(access(join(dist, lang, path, 'index.html'))).rejects.toMatchObject({ code: 'ENOENT' });
      }
    }
    await expect(access(join(dist, 'admin'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
