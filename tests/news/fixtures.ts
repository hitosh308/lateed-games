import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type { Language } from '../../src/i18n/index.ts';
import type { PostData } from '../../src/lib/content/schema.ts';
import { linkFixturePackages } from '../fixtures/isolated-modules.ts';

const exec = promisify(execFile);
const root = process.cwd();
const fixtureGame = 'the-last-world';
const imagePath = '/media/news-fixture.png';
const languages = ['ja', 'en'] as const;
type Fixture = Pick<PostData, 'type' | 'publishDate' | 'updatedDate' | 'gameSlug' | 'featuredImage'> & {
  slug: string;
  titles: Partial<Record<Language, string>>;
  ready?: boolean;
};

const articles: Fixture[] = [
  {
    slug: 'fixture-first-devlog',
    type: 'devlog',
    publishDate: '2026-06-10',
    gameSlug: fixtureGame,
    titles: { ja: 'テスト記事：開発日誌 A', en: 'Test article: Development log A' },
  },
  {
    slug: 'fixture-second-devlog',
    type: 'devlog',
    publishDate: '2026-06-10',
    gameSlug: fixtureGame,
    titles: { ja: 'テスト記事：開発日誌 B', en: 'Test article: Development log B' },
  },
  {
    slug: 'fixture-announcement',
    type: 'announcement',
    publishDate: '2026-06-17',
    titles: { ja: 'テスト記事：お知らせ' },
    ready: true,
  },
  {
    slug: 'fixture-update',
    type: 'update',
    publishDate: '2026-06-15',
    updatedDate: '2026-06-16',
    gameSlug: fixtureGame,
    featuredImage: 'news-fixture',
    titles: {
      ja: 'テスト記事：制作中の作品のアップデート',
      en: 'Test article: A development update for the upcoming game',
    },
  },
];

async function writeArticles(dir: string) {
  const mediaDir = join(dir, 'public/media');
  await mkdir(mediaDir, { recursive: true });
  const fixtureImage = Buffer.from(`<svg width="960" height="540" xmlns="http://www.w3.org/2000/svg">
    <rect width="960" height="540" fill="#17283a"/>
    <circle cx="710" cy="177" r="108" fill="#a9c2b4"/>
    <path fill="#617267" d="M0 384 300 150 570 397 742 258 960 420V540H0Z"/>
    <path fill="#314b3c" d="M0 465 260 307 518 480 758 402 960 496V540H0Z"/>
  </svg>`);
  await sharp(fixtureImage).png().toFile(join(mediaDir, 'news-fixture.png'));
  const registryPath = join(dir, 'src/content/media/registry.json');
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));
  registry.items.push({
    id: 'news-fixture', path: imagePath, kind: 'concept', width: 960, height: 540,
    alt: { ja: '幾何学模様の山並み', en: 'Geometric mountain shapes' },
    caption: { ja: 'テスト用画像', en: 'Test fixture image' },
    licenseRecordId: 'fixture', githubApproved: true, webApproved: true,
    githubApprovalRef: 'fixture', webApprovalRef: 'fixture',
  });
  await writeFile(registryPath, JSON.stringify(registry));

  for (const lang of languages) {
    const posts = join(dir, 'src/content/posts', lang);
    await mkdir(posts, { recursive: true });
    for (const { slug, titles, ready, ...metadata } of articles) {
      const title = titles[lang];
      if (!title) continue;
      const excerpt = lang === 'ja' ? 'ニュース画面の表示を確認するためのサンプル本文です。'
        : 'Sample text for checking the news layout.';
      const data = {
        schemaVersion: 1,
        publication: ready ? 'ready' : 'draft',
        ...(ready && { webApprovalRef: 'fixture' }),
        ...metadata,
        important: false,
        localeReady: true,
        title,
        excerpt,
        seo: { title, description: excerpt },
      };
      const frontmatter = Object.entries(data)
        .map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
      const heading = lang === 'ja' ? '確認項目' : 'What to check';
      const bodyLink = lang === 'ja' ? 'ホームへ' : 'Go to the home page';
      const body = `## ${heading}\n\n**${excerpt}**\n\n[${bodyLink}](/${lang}/)\n`;
      await writeFile(join(posts, slug + '.md'), `---\n${frontmatter}\n---\n\n${body}`);
    }
  }
}

export async function buildNewsFixture(dir: string, populated: boolean) {
  await Promise.all([
    ...['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json'].map((path) =>
      cp(join(root, path), join(dir, path), { recursive: true })),
    linkFixturePackages(root, dir),
  ]);

  await Promise.all([
    rm(join(dir, 'src/content/posts'), { force: true, recursive: true }),
    // Production legal records must not leak into the historical news fixture.
    rm(join(dir, 'src/content/legal'), { force: true, recursive: true }),
  ]);
  if (populated) await writeArticles(dir);

  await exec(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: dir,
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      SITE_BUILD_MODE: 'preview',
      SITE_BUILD_DATE: '2026-06-18',
    },
  });
}
