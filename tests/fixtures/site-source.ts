import { readFileSync, readdirSync } from 'node:fs';
import { parseFrontmatter } from 'astro/markdown';
import type { Language } from '../../src/i18n/index.ts';
import { gameSchema, mediaSchema, settingsSchema } from '../../src/lib/content/schema.ts';

const content = new URL('../../src/content/', import.meta.url);

export const sourceSettings = settingsSchema.parse(JSON.parse(readFileSync(new URL('settings/site.json', content), 'utf8')));
const registry = mediaSchema.parse(JSON.parse(readFileSync(new URL('media/registry.json', content), 'utf8')));
const approved = new Map(registry.items.filter((item) => item.githubApproved && item.webApproved).map((item) => [item.id, item]));
export const sourceMedia = (id: string | undefined) => id === undefined ? undefined : approved.get(id);

export function sourceGames(lang: Language) {
  const directory = new URL(`games/${lang}/`, content);
  return readdirSync(directory).filter((file) => file.endsWith('.md')).map((file) => {
    const { frontmatter, content } = parseFrontmatter(readFileSync(new URL(file, directory), 'utf8'));
    return { slug: file.slice(0, -3), game: gameSchema.parse(frontmatter), body: content };
  }).sort((a, b) => a.game.sortOrder - b.game.sortOrder || (a.slug < b.slug ? -1 : 1));
}
