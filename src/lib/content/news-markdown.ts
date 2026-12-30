import { isSlug } from '../routing.ts';
import { isInternalLink, isSteamUrl } from './links.ts';

const imagePrefix = 'news-image:';

export function newsImageMarkdown(id: string) {
  return `![](${imagePrefix}${id})`;
}

export function newsImageId(url: string) {
  const id = url.slice(imagePrefix.length);
  return url.startsWith(imagePrefix) && isSlug(id) ? id : undefined;
}

export function markdownLinkAllowed(url: string, approved?: ReadonlySet<string>) {
  return isInternalLink(url) || isSteamUrl(url) || approved?.has(url) === true;
}

export function newsImageError(
  image: { url: string; alt?: string | null; title?: string | null },
  standalone: boolean,
  approved: (id: string) => boolean,
) {
  const id = newsImageId(image.url);
  if (!id || image.alt || image.title || !standalone) return '画像は承認済み素材を段落間に挿入してください。';
  if (!approved(id)) return `承認済み素材が見つかりません (${id})。`;
}
