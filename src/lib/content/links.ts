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

// Only ordinary HTTPS web destinations may be registered. URL parsing also
// normalizes ambiguous hostnames and path segments, which we reject below.
export function isNewsExternalUrl(value: string): boolean {
  if (!/^https:\/\/[^/?#]+/.test(value) || /[^\x21-\x7e]|[\\<>"`]/.test(value)
    || /%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(value)) return false;
  const url = URL.parse(value);
  if (!url || (url.href !== value && url.href !== value.replace(/^(https:\/\/[^/?#]+)(?=[?#]|$)/, '$1/'))) return false;
  const host = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
  return url.protocol === 'https:' && !url.username && !url.password && !url.port
    && host.test(url.hostname) && !/\.(?:localhost|local|internal|test|onion)$/.test(url.hostname);
}

export const socialKinds = ['x', 'instagram', 'youtube', 'bluesky'] as const;
type SocialKind = typeof socialKinds[number];

// Compare identities without rewriting the saved URL. Channel IDs are case-sensitive.
export function socialProfileKey(kind: SocialKind, value: string): string | undefined {
  const url = httpsUrl(value);
  if (!url || /[?#]/.test(value) || !isSocialProfileUrl(kind, url)) return;
  const path = url.pathname.replace(/\/$/, '');
  const profile = kind === 'youtube' && !path.startsWith('/@')
    ? '/channel/' + path.split('/').at(-1)
    : path.toLowerCase();
  return kind + ':' + profile;
}

function isSocialProfileUrl(kind: SocialKind, { hostname, pathname }: URL): boolean {
  switch (kind) {
    case 'x':
      return (hostname === 'x.com' || hostname === 'twitter.com')
        && /^\/[a-z0-9_]{1,15}\/?$/i.test(pathname)
        && !/^\/(?:home|search|explore|intent|share|login|logout|signup|settings|messages|notifications|i|tos|privacy|compose)\/?$/i.test(pathname);
    case 'instagram':
      return (hostname === 'www.instagram.com' || hostname === 'instagram.com')
        && /^\/[a-z0-9_][a-z0-9_.]{0,29}\/?$/i.test(pathname)
        && !/^\/(?:accounts|about|direct|explore|p|reel|reels|stories|developer|legal)\/?$/i.test(pathname);
    case 'youtube':
      return (hostname === 'www.youtube.com' || hostname === 'youtube.com')
        && /^\/(?:@[a-z0-9_][a-z0-9_.-]{2,29}|channel\/UC[a-z0-9_-]{22})\/?$/i.test(pathname);
    case 'bluesky':
      return hostname === 'bsky.app'
        && /^\/profile\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]\/?$/.test(pathname);
  }
}
