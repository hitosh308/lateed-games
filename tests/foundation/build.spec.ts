import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { linkFixturePackages } from '../fixtures/isolated-modules.ts';

const exec = promisify(execFile);
const root = process.cwd();
const astro = join(root, 'node_modules/astro/bin/astro.mjs');

test('W7-D01/D02/D05/D09 builds an article and its untranslated route, and refuses unsafe builds', async () => {
  test.setTimeout(60_000);
  const temp = await mkdtemp(join(tmpdir(), 'web007b-build-'));
  const build = (mode: string) => exec(process.execPath, [astro, 'build'], {
    cwd: temp,
    env: { ...process.env, SITE_BUILD_MODE: mode, ASTRO_TELEMETRY_DISABLED: '1' },
  });

  try {
    await Promise.all([
      ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
        cp(join(root, path), join(temp, path), { recursive: true })),
      linkFixturePackages(root, temp),
    ]);
    // Explicitly exercise missing legal pages even after the real site is published.
    await rm(join(temp, 'src/content/legal'), { recursive: true, force: true });
    const posts = join(temp, 'src/content/posts/en');
    await mkdir(posts, { recursive: true });
    const path = join(posts, 'preview-article.md');
    const fixture = await readFile(join(root, 'tests/fixtures/preview-article.md'), 'utf8');
    await writeFile(path, fixture);
    for (const lang of ['ja', 'en']) {
      const games = join(temp, 'src/content/games', lang);
      const sample = await readFile(join(games, 'the-last-world.md'), 'utf8');
      for (const slug of ['fixture-game', 'index']) {
        await writeFile(join(games, slug + '.md'), sample.replaceAll('THE LAST WORLD', 'Fixture game'));
      }
    }
    await expect(build('release')).rejects.toThrow('release requires approved Japanese and English privacy pages');
    await expect(build('bad')).rejects.toThrow('SITE_BUILD_MODE');
    await expect(access(join(temp, 'dist/sitemap.xml'))).rejects.toThrow();

    await build('preview');
    const readPage = (path: string) => readFile(join(temp, 'dist', path, 'index.html'), 'utf8');
    for (const lang of ['ja', 'en']) {
      const games = await readPage(`${lang}/games`);
      for (const slug of ['fixture-game', 'index']) {
        expect(games).toContain(`href="/${lang}/games/${slug}/"`);
        expect(await readPage(`${lang}/games/${slug}`)).toContain('Fixture game');
      }
    }
    const [article, translation, english, japanese] = await Promise.all([
      readPage('en/news/preview-article'), readPage('ja/news/preview-article'),
      readPage('en/news'), readPage('ja/news'),
    ]);
    expect(article).toContain('<strong>fixture paragraph</strong>');
    expect(article).toContain('href="/ja/news/preview-article/"');
    expect(translation).toContain('この記事は日本語に未翻訳です');
    expect(translation).toContain('href="/en/news/preview-article/"');
    expect(translation).not.toContain('fixture paragraph');
    expect(english).toContain('href="/en/news/preview-article/"');
    expect(japanese).not.toContain('href="/ja/news/preview-article/"');
    for (const html of [article, translation, english, japanese]) {
      expect(html).toContain('name="robots" content="noindex"');
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain('rel="alternate"');
    }
    expect(await readdir(join(temp, 'dist'))).not.toEqual(expect.arrayContaining(['admin']));
    expect(await readdir(join(temp, 'dist'))).not.toEqual(expect.arrayContaining(['sitemap.xml']));

    await writeFile(path, fixture.replace('localeReady: true', 'localeReady: true\nlocaleReady: false'));
    await expect(build('preview')).rejects.toThrow('duplicate YAML key');
    await writeFile(path, fixture + '\n<strong>HTML is not allowed</strong>\n');
    await expect(build('preview')).rejects.toThrow('Raw HTML');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
