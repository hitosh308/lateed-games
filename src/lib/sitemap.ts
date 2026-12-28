import { languages } from '../i18n/index.ts';
import type { SiteContent } from './content/validate.ts';
import { getGames, getPosts } from './content/views.ts';
import { makePageMeta } from './seo.ts';
import type { IndexKind, Route } from './routing.ts';

export const sitemapPath = '/sitemap.xml';

const indexes: readonly IndexKind[] = ['home', 'games', 'news', 'support', 'privacy'];

export function renderSitemap(content: SiteContent): string | undefined {
  if (content.options.mode !== 'release') return;

  const routes: Route[] = [{ kind: 'root' }];
  for (const lang of languages) {
    routes.push(...indexes.map((kind) => ({ lang, kind })));
    for (const { slug } of getGames(lang, content)) routes.push({ lang, kind: 'game', slug });
    for (const { slug } of getPosts(lang, content)) routes.push({ lang, kind: 'post', slug });
  }

  const entries = routes.flatMap((route) => {
    const { canonical } = makePageMeta(route, content, content.options.mode);
    // Canonicals are built from the fixed origin, known route parts and validated slugs.
    return canonical ? [`  <url><loc>${canonical}</loc></url>`] : [];
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}
