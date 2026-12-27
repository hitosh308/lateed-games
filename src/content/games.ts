import { getCollection } from 'astro:content';
import type { Language } from '../i18n';

export async function getGames(lang: Language) {
  const prefix = `${lang}/`;
  const entries = await getCollection('games', ({ id }) => id.startsWith(prefix));

  return entries.map((entry) => ({ entry, slug: entry.id.slice(prefix.length) }));
}

export function gamePath(lang: Language, slug: string) {
  return `/${lang}/games/${slug}/`;
}
