import { getCollection, getEntry, render } from 'astro:content';
import { isLanguage, isSlug } from '../routing.ts';
import { readBuildOptions, type BuildOptions } from './build-mode.ts';
import { validateContent, type SiteContent } from './validate.ts';

export * from './views.ts';
export { getGameCTA } from './cta.ts';

export type MarkdownHandle = () => ReturnType<typeof render>;
export type LoadedSiteContent = SiteContent<MarkdownHandle>;

let buildContent: Promise<LoadedSiteContent> | undefined;

export function loadSiteContent(options?: BuildOptions): Promise<LoadedSiteContent> {
  if (options) return load(options);
  if (import.meta.env.DEV) return load(readBuildOptions());
  return buildContent ??= load(readBuildOptions());
}

async function load(options: BuildOptions): Promise<LoadedSiteContent> {
  const [games, posts, legal, settings, faq, media] = await Promise.all([
    getCollection('games'), getCollection('posts'), getCollection('legal'),
    getEntry('settings', 'data'), getEntry('faq', 'data'), getEntry('media', 'data'),
  ]);
  if (!settings || !faq || !media) {
    throw new Error('Required content is missing: settings/site.json, support/faq.json or media/registry.json');
  }
  return validateContent({
    games: games.map((entry) => withBody(entry, () => render(entry))),
    posts: posts.map((entry) => withBody(entry, () => render(entry))),
    legal: legal.map((entry) => withBody(entry, () => render(entry))),
    settings: settings.data,
    faq: faq.data.items,
    media: media.data.items,
  }, options);
}

function withBody<T>(entry: { id: string; filePath?: string; data: T }, body: MarkdownHandle) {
  const [lang, slug] = entry.id.split('/');
  const path = entry.filePath ?? entry.id;
  if (!isLanguage(lang) || !isSlug(slug)) throw new Error(`${path}: invalid language or slug`);
  return { lang, slug, path, data: entry.data, body };
}
