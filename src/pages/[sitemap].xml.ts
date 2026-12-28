import type { APIRoute, GetStaticPaths } from 'astro';
import { readBuildOptions } from '../lib/content/build-mode.ts';
import { loadSiteContent } from '../lib/content/index.ts';
import { renderSitemap } from '../lib/sitemap.ts';

export const getStaticPaths = (() => readBuildOptions().mode === 'release'
  ? [{ params: { sitemap: 'sitemap' } }]
  : []) satisfies GetStaticPaths;

export const GET: APIRoute = async () => {
  const xml = renderSitemap(await loadSiteContent());
  if (!xml) throw new Error('Sitemap requires release content');
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
