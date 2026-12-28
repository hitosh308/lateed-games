import type { APIRoute } from 'astro';
import { readBuildOptions } from '../lib/content/build-mode.ts';
import { siteOrigin } from '../lib/routing.ts';
import { sitemapPath } from '../lib/sitemap.ts';

export const GET: APIRoute = () => {
  const body = readBuildOptions().mode === 'preview'
    ? 'User-agent: *\nDisallow: /\n'
    : `User-agent: *\nAllow: /\nSitemap: ${siteOrigin}${sitemapPath}\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
