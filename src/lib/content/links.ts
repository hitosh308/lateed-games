import { isSlug, siteOrigin } from '../routing.ts';

export function httpsUrl(value: string): URL | undefined {
  if (!/^https:\/\/[a-z0-9.-]+\//.test(value) || /[\\\s\u0000-\u001f\u007f%]/.test(value)) return;
  const url = URL.parse(value);
  if (url && !url.username && !url.password && !url.port && url.href === value && !url.search && !url.hash) {
    return url;
  }
}

export function isSteamUrl(value: string): boolean {
  const url = httpsUrl(value);
  return url?.hostname === 'store.steampowered.com' && /^\/app\/[1-9][0-9]*\/$/.test(url.pathname);
}

export function isDemoUrl(value: string, slug: string): boolean {
  const url = httpsUrl(value);
  if (url?.hostname !== 'play.lateed-games.com') return false;
  const segments = url.pathname.slice(1, -1).split('/');
  return url.pathname.endsWith('/') && segments[0] === slug && segments.every(isSlug);
}

export function isInternalLink(value: string): boolean {
  if (/^#[a-z0-9_-]+$/i.test(value) || value === '/') return true;
  if (value.startsWith(siteOrigin + '/')) return isInternalLink(value.slice(siteOrigin.length));
  const match = /^\/(?:ja|en)\/(?:(?:games|news|support|privacy)\/)?(?:#[a-z0-9_-]+)?$/i.exec(value);
  if (match && value === value.toLowerCase()) return true;
  const detail = /^\/(?:ja|en)\/(?:games|news)\/([^/]+)\/(?:#[a-z0-9_-]+)?$/.exec(value);
  return !!detail && isSlug(detail[1]);
}
