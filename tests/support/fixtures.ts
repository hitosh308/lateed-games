import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FaqItem } from '../../src/lib/content/schema.ts';
import { copyMediaFixtureProject, fixtureMarkdown, writeFixtureFiles } from '../fixtures/isolated-media.ts';
import { fixtureInput, gamePair } from '../fixtures/foundation.ts';

const exec = promisify(execFile);
const root = process.cwd();
const faq: FaqItem[] = [
  {
    id: 'fixture-beta', gameSlug: 'the-last-world', order: 10, publication: 'draft',
    question: { ja: '表示確認用：体験版の情報はどこにありますか？', en: 'Fixture: Where can I find demo information?' },
    answer: { ja: '表示確認用の回答です。', en: 'This answer is for layout testing.' },
  },
  {
    id: 'fixture-general', order: 0, publication: 'ready', webApprovalRef: 'fixture',
    question: { ja: '表示確認用：サイトの更新はどこで確認できますか？', en: 'Fixture: Where can I see site updates?' },
    answer: { ja: 'お知らせをご覧ください。', en: 'See the news page.' },
  },
  {
    id: 'fixture-alpha', gameSlug: 'the-last-world', order: 10, publication: 'draft',
    question: { ja: '表示確認用：作品の情報はどこにありますか？', en: 'Fixture: Where can I find game information?' },
    answer: {
      ja: '作品ページでゲーム情報をご確認ください。\n最新情報はお知らせに掲載されます。',
      en: 'See the game page for more information.\nUpdates appear on the news page.',
    },
    link: {
      label: { ja: '作品ページを見る', en: 'View the game page' },
      path: { ja: '/ja/games/the-last-world/', en: '/en/games/the-last-world/' },
    },
  },
];

async function writePrivacy(dir: string, lang: 'ja' | 'en', publication: 'ready' | 'draft') {
  const title = lang === 'ja' ? '表示確認用のプライバシー情報' : 'Privacy layout fixture';
  const heading = lang === 'ja' ? '表示確認用の見出し' : 'Sample section';
  const paragraph = lang === 'ja' ? '表示確認用の本文です。' : 'Sample text for layout testing.';
  const directory = join(dir, 'src/content/legal', lang);
  await mkdir(directory, { recursive: true });
  const data = {
    schemaVersion: 1,
    publication,
    ...(publication === 'ready' && { webApprovalRef: 'fixture' }),
    revisedDate: '2026-06-18',
    title,
    seo: { title, description: paragraph },
  };
  const frontmatter = Object.entries(data)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
  await writeFile(join(directory, 'privacy.md'), `---\n${frontmatter}\n---\n\n## ${heading}\n\n**${paragraph}**\n`);
}

export async function buildSupportFixture(dir: string, populated: boolean) {
  await copyMediaFixtureProject(root, dir);
  await writeFixtureFiles(dir, Object.fromEntries(gamePair('the-last-world')
    .map((game) => ['src/content/' + game.path, fixtureMarkdown(game)])));
  const settings = fixtureInput().settings;
  settings.contact = populated
    ? { state: 'available', email: 'support+fixture@example.test', webApprovalRef: 'fixture' }
    : { state: 'preparing' };
  await writeFixtureFiles(dir, {
    'src/content/settings/site.json': JSON.stringify(settings),
    'src/content/support/faq.json': JSON.stringify({ schemaVersion: 1, items: populated ? faq : [] }),
  });
  if (populated) {
    await Promise.all([writePrivacy(dir, 'ja', 'ready'), writePrivacy(dir, 'en', 'ready')]);
  } else {
    await writePrivacy(dir, 'en', 'draft');
  }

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
