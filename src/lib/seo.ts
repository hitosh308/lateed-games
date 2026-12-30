import { alternateLanguage, languages, messages, type Language } from '../i18n/index.ts';
import { localPath, routePath, siteOrigin, type LocalPage, type Route } from './routing.ts';
import type { BuildMode } from './content/build-mode.ts';
import type { SiteContent } from './content/validate.ts';
import { getBrandLogo, getGame, getMedia, getPost, getPrivacy } from './content/views.ts';

export interface PageMeta {
  title: string;
  description: string;
  canonical?: string;
  alternates: readonly { lang: Language | 'x-default'; href: string }[];
  ogImage?: { url: string; alt: string; width: number; height: number };
  noindex: boolean;
}

function hasPage(route: LocalPage, content: SiteContent) {
  switch (route.kind) {
    case 'game': return !!getGame(route.lang, route.slug, content);
    case 'post': return getPost(route.lang, route.slug, content).kind === 'published';
    case 'privacy': return !!getPrivacy(route.lang, content);
    default: return true;
  }
}

const homeAlternates: PageMeta['alternates'] = [
  ...languages.map((lang) => ({ lang, href: siteOrigin + routePath(lang, 'home') })),
  { lang: 'x-default', href: siteOrigin + '/' },
];

export function getLocaleAlternates(route: Route, content: SiteContent): PageMeta['alternates'] {
  if (content.options.mode === 'preview') return [];
  if (route.kind === 'root' || route.kind === 'home') return homeAlternates;
  if (!('lang' in route) || !hasPage(route, content)) return [];
  if (!languages.every((lang) => hasPage({ ...route, lang }, content))) return [];
  return languages.map((lang) => ({ lang, href: siteOrigin + localPath({ ...route, lang }) }));
}

export function getLanguageSwitch(route: LocalPage, content: SiteContent) {
  const lang = alternateLanguage[route.lang];
  if (route.kind === 'game' && !getGame(lang, route.slug, content)) return routePath(lang, 'games');
  if (route.kind === 'post' && getPost(lang, route.slug, content).kind === 'missing') return routePath(lang, 'news');
  return localPath({ ...route, lang });
}

export function makePageMeta(route: Route, content: SiteContent, mode: BuildMode): PageMeta {
  const lang = 'lang' in route ? route.lang : 'ja';
  const ui = messages[lang];
  const siteName = content.settings.siteName;
  const hasCanonicalPage = route.kind === 'root' || ('lang' in route && hasPage(route, content));
  const noindex = mode === 'preview' || content.options.mode === 'preview' || !hasCanonicalPage;
  const titles = {
    root: ui.languageSelectionTitle, home: ui.home, games: ui.games, news: ui.news, support: ui.support,
    privacy: ui.privacy, '404': ui.notFound, admin: ui.admin, game: ui.games, post: ui.untranslated,
  };
  const post = route.kind === 'post' ? getPost(lang, route.slug, content) : undefined;
  const game = route.kind === 'game' ? getGame(lang, route.slug, content) : undefined;
  const seo = route.kind === 'game' ? game?.seo
    : route.kind === 'privacy' ? getPrivacy(lang, content)?.seo
    : post?.kind === 'published' ? post.post.seo : undefined;
  const homeSeo = route.kind === 'home' ? content.settings.homeSeo : undefined;
  const title = seo?.title ?? homeSeo?.title[lang] ?? titles[route.kind];
  const image = noindex ? undefined
    : getMedia(seo?.ogImage, lang, content) ?? game?.hero
      ?? (post?.kind === 'published' ? post.post.image : undefined)
      ?? getMedia(content.settings.defaultOgImage, lang, content)
      ?? getBrandLogo('footerLogo', lang, content);
  return {
    title: title === siteName ? title : `${title} | ${siteName}`,
    description: seo?.description ?? homeSeo?.description[lang] ?? ui.descriptions[route.kind],
    noindex,
    canonical: noindex ? undefined : siteOrigin + ('lang' in route ? localPath(route) : '/'),
    alternates: noindex ? [] : getLocaleAlternates(route, content),
    ogImage: image && { url: siteOrigin + image.path, alt: image.alt || image.caption || siteName, width: image.width, height: image.height },
  };
}
