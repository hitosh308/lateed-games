import type { Language } from '../../i18n';

export interface TrailerPoster {
  path: string;
  width: number;
  height: number;
}

export interface Trailer {
  src: `/trailers/${string}.${'mp4' | 'webm'}`;
  poster: TrailerPoster;
  durationSeconds: number;
  captions: Record<Language, `/trailers/${string}.vtt`>;
  burnedInCaptionLanguage?: Language;
  description?: string;
}
