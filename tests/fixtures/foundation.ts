import { languages, type Language } from '../../src/i18n/index.ts';
import { gameSchema, legalSchema, postSchema, settingsSchema, type GameData, type PostData } from '../../src/lib/content/schema.ts';
import type { ContentInput } from '../../src/lib/content/validate.ts';

export const previewOptions = { mode: 'preview', today: '2026-06-01' } as const;
export const releaseOptions = { mode: 'release', today: previewOptions.today } as const;

export function gamePair(slug = 'fixture-game', options: Partial<GameData> = {}) {
  return languages.map((lang) => ({
    lang, slug, path: `games/${lang}/${slug}.md`, body: 'Fixture story',
    data: gameSchema.parse({
      schemaVersion: 1, publication: 'ready', webApprovalRef: 'fixture-game-web',
      theme: 'brand', status: 'development', platformLabelCode: 'steam_planned',
      title: lang === 'en' ? 'Fixture game' : 'テスト作品', sortOrder: 1,
      genre: 'RPG', summary: 'Fixture summary', gallery: [], features: [],
      seo: { title: 'Fixture game SEO', description: 'Fixture description' },
      ...options,
    }),
  }));
}

export function postFile(lang: Language, slug: string, options: Partial<PostData> = {}) {
  return {
    lang, slug, path: `posts/${lang}/${slug}.md`, body: 'Fixture post',
    data: postSchema.parse({
      schemaVersion: 1, publication: 'ready', webApprovalRef: 'fixture-post-web',
      type: 'devlog', important: false, localeReady: true, publishDate: '2026-05-31',
      title: 'Fixture post', excerpt: 'Fixture excerpt',
      seo: { title: 'Fixture post SEO', description: 'Fixture description' },
      ...options,
    }),
  };
}

export function fixtureInput(): ContentInput<string> {
  return {
    games: gamePair(),
    posts: [postFile('en', 'english-only'), ...languages.map((lang) => postFile(lang, 'paired'))],
    settings: settingsSchema.parse({
      schemaVersion: 1, siteName: 'LATEED GAMES', defaultLocale: 'ja',
      brandIntro: { ja: 'テスト紹介文', en: 'Fixture brand intro' },
      socialLinks: [], contact: { state: 'preparing' },
    }),
    legal: languages.map((lang) => ({
      lang, slug: 'privacy', path: `legal/${lang}/privacy.md`, body: 'Fixture law',
      data: legalSchema.parse({
        schemaVersion: 1, publication: 'ready', webApprovalRef: 'fixture-privacy-web',
        title: 'Fixture privacy', revisedDate: '2026-05-24',
        seo: { title: 'Fixture privacy SEO', description: 'Fixture description' },
      }),
    })),
    media: [],
    faq: [],
  };
}
