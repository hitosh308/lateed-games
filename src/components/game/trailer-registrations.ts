import type { Language } from '../../i18n';
import type { Trailer } from '../shared/trailer';

type TrailerRegistration = Omit<Trailer, 'poster' | 'description'> & {
  posterAsset: string;
  webApprovalRef: string;
  description?: Partial<Record<Language, string>>;
};

// Entries require Web approval for the trailer and an approved videoPoster asset.
export const trailerRegistrations: Readonly<Partial<Record<string, TrailerRegistration>>> = {
  'the-last-world': {
    posterAsset: 'tlw-siblings',
    webApprovalRef: 'WEB-009A-IMP02-OWNER-20261228',
    src: '/trailers/the-last-world/trailer.mp4',
    durationSeconds: 64,
    captions: {
      ja: '/trailers/the-last-world/ja.vtt',
      en: '/trailers/the-last-world/en.vtt',
    },
    burnedInCaptionLanguage: 'ja',
    description: {
      ja: '月を望む港に波と鐘の音が響く。地図を囲むカイとミナ。海が壁のように立ち上がり、黒い船が現れる。ミナの地図を手に、カイは青い小竜ルクスと港を駆け、光の門を越える。仲間との旅、黒い獣との戦い、ガラス越しに手を伸ばす二人。作品タイトルに続き、濃紺の背景にLATEED GAMESのロゴが映る。',
      en: 'Waves lap against the harbor and a bell rings under the Moon. Kai and Mina lean over a map. A wall of water rises, revealing a black ship. With Mina’s map in hand, Kai runs through the harbor alongside a little blue dragon and crosses a gate of light. He travels with friends and battles a dark beast. Two hands reach toward each other through glass. The title appears, followed by the LATEED GAMES logo on navy blue.',
    },
  },
};
