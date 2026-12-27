import { languages, type Language } from '../../i18n';
import type { LoadedSiteContent } from '../../lib/content';
import { getMedia } from '../../lib/content/views';
import type { Trailer } from '../shared/trailer';
import { trailerRegistrations } from './trailer-registrations';

export function getGameTrailer(slug: string, lang: Language, content: LoadedSiteContent): Trailer | undefined {
  const registration = Object.hasOwn(trailerRegistrations, slug) ? trailerRegistrations[slug] : undefined;
  if (!registration) return;

  const { posterAsset, webApprovalRef, src, durationSeconds, captions, burnedInCaptionLanguage, description } = registration;
  const poster = getMedia(posterAsset, lang, content);
  const prefix = `/trailers/${slug}/`;
  const videoFile = /^[a-z0-9][a-z0-9_-]*\.(mp4|webm)$/;
  const captionFile = /^[a-z0-9][a-z0-9_-]*\.vtt$/;
  if (poster?.kind !== 'videoPoster' || !webApprovalRef.trim() || !Number.isSafeInteger(durationSeconds) || durationSeconds <= 0
    || !src.startsWith(prefix) || !videoFile.test(src.slice(prefix.length))
    || !languages.every((language) => {
      const path = captions[language];
      return path?.startsWith(prefix) && captionFile.test(path.slice(prefix.length));
    })) {
    throw new Error(`Invalid trailer registration for ${slug}`);
  }

  return { src, poster, durationSeconds, captions, burnedInCaptionLanguage, description: description?.[lang] };
}
