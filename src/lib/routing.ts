import { languages, type Language } from '../i18n/index.ts';

export const siteOrigin = 'https://lateed-games.com';
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isSlug(value: string) {
  return value.length <= 80 && slugPattern.test(value);
}

export function isLanguage(value: string): value is Language {
  return languages.some((lang) => lang === value);
}

export type IndexKind = 'home' | 'games' | 'news' | 'support' | 'privacy';
export type DetailKind = 'game' | 'post';
export type LocalPage = { lang: Language } & (
  | { kind: IndexKind }
  | { kind: DetailKind; slug: string }
);
export type Route = LocalPage | { kind: 'root' | '404' | 'admin' };

export function routePath(lang: Language, kind: IndexKind): string;
export function routePath(lang: Language, kind: DetailKind, slug: string): string;
export function routePath(lang: Language, kind: IndexKind | DetailKind, slug?: string): string {
  if (!isLanguage(lang)) throw new Error('Invalid route language');
  switch (kind) {
    case 'game':
    case 'post':
      if (!slug || !isSlug(slug)) throw new Error('Invalid route slug');
      return `/${lang}/${kind === 'game' ? 'games' : 'news'}/${slug}/`;
    case 'home':
    case 'games':
    case 'news':
    case 'support':
    case 'privacy':
      if (slug !== undefined) throw new Error('Slug is only valid for detail routes');
      return kind === 'home' ? `/${lang}/` : `/${lang}/${kind}/`;
    default:
      throw new Error('Invalid route kind');
  }
}

export function localPath(route: LocalPage): string {
  return 'slug' in route ? routePath(route.lang, route.kind, route.slug) : routePath(route.lang, route.kind);
}
