import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { stringify } from 'yaml';
import mediaRegistry from '../../src/content/media/registry.json' with { type: 'json' };
import { languages } from '../../src/i18n/index.ts';
import { fixtureInput, gamePair, postFile, releaseOptions } from '../fixtures/foundation.ts';
import { linkFixturePackages } from '../fixtures/isolated-modules.ts';

const exec = promisify(execFile);
const origin = 'https://lateed-games.com';
const homeAlternates = [
  ['ja', origin + '/ja/'], ['en', origin + '/en/'], ['x-default', origin + '/'],
];

test('WEB-011 release fixture generates public canonical URLs with localized OGP images', async ({ page }) => {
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
    // Use fixture records for both the refusal cases and the exact sitemap check.
    await Promise.all([
      rm(join(temp, 'src/content/legal'), { recursive: true, force: true }),
      rm(join(temp, 'src/content/posts'), { recursive: true, force: true }),
    ]);
    await expect(build()).rejects.toThrow('release requires approved Japanese and English privacy pages');

    const input = fixtureInput();
    const records = [
      ...input.legal,
      ...gamePair('localized-og', { heroAsset: 'tlw-black-ship' }).map((game) => ({
        ...game,
        data: { ...game.data, seo: { ...game.data.seo, ogImage: game.lang === 'ja' ? 'tlw-astera' : 'tlw-siblings' } },
      })),
      ...input.posts.map((post) => post.slug === 'paired' ? {
        ...post,
        data: {
          ...post.data,
          featuredImage: 'tlw-black-ship',
          seo: { ...post.data.seo, ogImage: post.lang === 'ja' ? 'tlw-siblings' : 'tlw-astera' },
        },
      } : { ...post, data: { ...post.data, featuredImage: 'tlw-black-ship' } }),
      postFile('ja', 'english-only', { localeReady: false, featuredImage: 'tlw-black-ship' }),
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
    const sha = 'a'.repeat(40);
    const home = join(temp, 'home');
    const staging = join(home, 'lateed-games-releases');
    const web = join(home, 'www/lateed-games');
    await mkdir(staging, { recursive: true });
    await mkdir(web, { recursive: true });
    const builder = join(root, 'cms-production/build-release.mjs');
    const site = join(staging, sha);
    // Run the official build/staging steps with an isolated approval fixture.
    await exec(process.execPath, ['--input-type=module', '-e', `
      const { buildStatic } = await import(process.argv[2]);
      const [checkout, site, sha] = process.argv.slice(3);
      await buildStatic(checkout, site, sha, {
        headSha: sha, event: 'push', headBranch: 'main', status: 'completed', conclusion: 'success',
        url: 'https://github.com/hitosh308/lateed-games/actions/runs/1',
      });
    `, 'web012-fixture', builder, temp, site, sha], {
      env: { ...process.env, SITE_BUILD_MODE: 'preview', SITE_BUILD_DATE: 'invalid', ASTRO_TELEMETRY_DISABLED: '1' },
    });
    const digest = createHash('sha256').update(await readFile(join(site, 'release.json'))).digest('hex');
    await exec('sh', [join(root, 'cms-production/deploy-static.sh'), '--apply', sha, digest], {
      env: { ...process.env, HOME: home },
    });
    expect(await readFile(join(web, 'sitemap.xml'))).toEqual(await readFile(xml));
    expect(await readFile(join(web, 'trailers/the-last-world/en.vtt'))).toEqual(
      await readFile(join(dist, 'trailers/the-last-world/en.vtt')),
    );

    expect(await readFile(join(dist, 'robots.txt'), 'utf8')).toBe(
      `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`,
    );
    const sharedPaths = [
      '', 'games/', 'news/', 'support/', 'privacy/', 'games/the-last-world/', 'games/localized-og/', 'news/paired/',
    ];
    const expectedImages: Record<string, string> = {
      '/ja/games/localized-og/': 'tlw-astera',
      '/en/games/localized-og/': 'tlw-siblings',
      '/ja/news/paired/': 'tlw-siblings',
      '/en/news/paired/': 'tlw-astera',
      '/ja/games/the-last-world/': 'tlw-black-ship',
      '/en/games/the-last-world/': 'tlw-black-ship',
      '/en/news/english-only/': 'tlw-black-ship',
    };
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
      const post = localPath.startsWith('news/') && localPath !== 'news/';
      const imageId = expectedImages[path] ?? 'brand-logo-navy';
      const image = mediaRegistry.items.find(({ id }) => id === imageId);
      if (!image) throw new Error(`Missing expected fixture image: ${imageId}`);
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
          'og:image': origin + image.path,
          'og:image:alt': image.alt[lang] || image.caption[lang],
          'og:image:width': String(image.width),
          'og:image:height': String(image.height),
        },
      });
      await access(join(dist, image.path));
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
