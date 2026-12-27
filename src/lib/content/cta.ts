import type { Language } from '../../i18n/index.ts';
import { routePath } from '../routing.ts';
import { isDemoUrl, isSteamUrl } from './links.ts';
import type { GameData } from './schema.ts';

const mainLabels = {
  development: 'readDevelopment',
  announced: 'steamWishlist',
  released: 'steamPurchase',
  on_sale: 'steamCheck',
} as const;

export type CtaLabel = (typeof mainLabels)[keyof typeof mainLabels] | 'playDemo';
export type CtaLink =
  | { labelKey: CtaLabel; available: true; external: boolean; href: string }
  | { labelKey: CtaLabel; available: false; external: false; href?: never };

type GameCTAInput = Pick<GameData, 'status' | 'steamUrl' | 'demoUrl' | 'demoApproved' | 'webApprovalRef' | 'publication'> & {
  slug: string;
};

export function getGameCTA(game: GameCTAInput, lang: Language): { primary: CtaLink; secondary?: CtaLink } {
  const labelKey = mainLabels[game.status];
  const approved = game.publication === 'ready' && !!game.webApprovalRef;
  let primary: CtaLink = { labelKey, available: false, external: false };
  if (game.status === 'development') {
    primary = { labelKey, available: true, external: false, href: routePath(lang, 'news') };
  } else if (approved && game.steamUrl && isSteamUrl(game.steamUrl)) {
    primary = { labelKey, available: true, external: true, href: game.steamUrl };
  }
  const demo = game.demoApproved && approved && game.demoUrl && isDemoUrl(game.demoUrl, game.slug);
  return demo
    ? { primary, secondary: { labelKey: 'playDemo', available: true, external: true, href: game.demoUrl! } }
    : { primary };
}
