import { isDeepStrictEqual } from 'node:util';
import { languages, type Language } from '../../i18n/index.ts';
import { isLanguage, isSlug } from '../routing.ts';
import type { BuildOptions } from './build-mode.ts';
import { isDemoUrl, isSteamUrl } from './links.ts';
import { invalidSiteAsset, isLogoOriginal } from './site-settings.ts';
import { gameShared, isIsoDate, postShared, type FaqItem, type GameData, type LegalData, type MediaItem, type PostData, type Settings } from './schema.ts';

export interface Localized<T, Body> {
  lang: Language;
  slug: string;
  path: string;
  data: T;
  body: Body;
}
type Pair<T> = Readonly<Partial<Record<Language, T>>>;

export interface ContentInput<Body> {
  games: readonly Localized<GameData, Body>[];
  posts: readonly Localized<PostData, Body>[];
  legal: readonly Localized<LegalData, Body>[];
  settings: Settings;
  faq: readonly FaqItem[];
  media: readonly MediaItem[];
}

export interface SiteContent<Body = unknown> {
  options: BuildOptions;
  games: ReadonlyMap<string, Pair<Localized<GameData, Body>>>;
  posts: ReadonlyMap<string, Pair<Localized<PostData, Body>>>;
  legal: Pair<Localized<LegalData, Body>>;
  settings: Settings;
  faq: readonly FaqItem[];
  media: ReadonlyMap<string, MediaItem>;
}

function fail(path: string, field: string, reason: string): never {
  throw new Error(`${path} [${field}]: ${reason}`);
}

function uniqueBy<T>(items: readonly T[], key: (item: T) => string, path: string, field: string): Map<string, T> {
  const values = new Map<string, T>();
  for (const item of items) {
    const id = key(item);
    if (values.has(id)) fail(path, field, `duplicate ${id}`);
    values.set(id, item);
  }
  return values;
}

function pairs<T, Body>(
  records: readonly Localized<T, Body>[],
  sharedFields: readonly string[] = [],
) {
  const result = new Map<string, Partial<Record<Language, Localized<T, Body>>>>();
  for (const record of records) {
    if (!isLanguage(record.lang) || !isSlug(record.slug)) fail(record.path, 'path', 'invalid language or slug');
    const pair = result.get(record.slug) ?? {};
    if (pair[record.lang]) fail(record.path, 'path', 'duplicate language for this slug');
    pair[record.lang] = record;
    result.set(record.slug, pair);
  }
  for (const { ja, en } of result.values()) {
    if (!ja || !en) continue;
    for (const field of sharedFields as (keyof T & string)[]) {
      if (!isDeepStrictEqual(ja.data[field], en.data[field])) {
        fail(en.path, field, `shared value differs from ${ja.path}`);
      }
    }
  }
  return result;
}

function requireReadyApproval(record: { publication: string; webApprovalRef?: string }, path: string) {
  if (record.publication === 'ready' && !record.webApprovalRef) {
    fail(path, 'webApprovalRef', 'required for ready content');
  }
}

export function validateContent<Body>(input: ContentInput<Body>, options: BuildOptions): SiteContent<Body> {
  const { mode, today } = options;
  if (!isIsoDate(today)) throw new Error('Build date must be a valid YYYY-MM-DD date in JST');
  const release = mode === 'release';
  const games = pairs(input.games, Object.keys(gameShared.shape));
  const posts = pairs(input.posts, Object.keys(postShared.shape));
  const legal = pairs(input.legal).get('privacy') ?? {};
  if (input.legal.some((entry) => entry.slug !== 'privacy')) {
    fail('src/content/legal', 'path', 'expected privacy.md');
  }

  const mediaPath = 'src/content/media/registry.json';
  const media = uniqueBy(input.media, (item) => item.id, mediaPath, 'id');
  uniqueBy(input.media, (item) => item.path, mediaPath, 'path');
  for (const asset of input.media) {
    if (!asset.githubApproved || !asset.webApproved) fail(mediaPath, asset.id, 'GitHub and Web approval are required');
    if (asset.kind === 'logo' && !isLogoOriginal(asset.width, asset.height)) {
      fail(mediaPath, asset.id, 'logo must have the 1700 × 1050 original dimensions');
    }
  }

  function asset(id: string | undefined, path: string, field: string) {
    if (id !== undefined && !media.has(id)) fail(path, field, `unknown asset ${id}`);
  }
  function gameRef(slug: string | undefined, path: string, field: string, mustBeReady: boolean) {
    if (slug === undefined) return;
    const game = games.get(slug);
    if (!game?.ja || !game.en || (mustBeReady && game.ja.data.publication !== 'ready')) {
      fail(path, field, `game ${slug} is missing or ineligible`);
    }
  }

  for (const { ja, en } of games.values()) {
    const entry = ja ?? en!;
    if (!ja || !en) fail(entry.path, 'path', 'games require a Japanese and English pair');
  }
  for (const { path, slug, data } of input.games) {
    requireReadyApproval(data, path);
    if (data.status === 'development') {
      if (data.steamUrl || data.releaseDate || data.platformLabelCode !== 'steam_planned') {
        fail(path, 'status', 'development requires steam_planned and excludes Steam URL and release date');
      }
    } else {
      if (data.platformLabelCode !== 'steam') fail(path, 'platformLabelCode', 'expected steam');
      if (data.steamUrl && !isSteamUrl(data.steamUrl)) fail(path, 'steamUrl', 'expected the canonical Steam app URL');
      if (release && data.publication === 'ready' && !data.steamUrl) fail(path, 'steamUrl', 'required for release');
    }
    if ((data.status === 'released' || data.status === 'on_sale') && data.releaseDate && data.releaseDate > today) {
      fail(path, 'releaseDate', 'released or on-sale games cannot have a future release date');
    }
    if (data.status === 'announced' && data.releaseDate && data.releaseDate < today) {
      fail(path, 'releaseDate', 'announced games cannot have a past release date');
    }
    if (data.demoUrl && !isDemoUrl(data.demoUrl, slug)) fail(path, 'demoUrl', 'expected the approved play host and game path');
    if (data.demoApproved && (!data.demoUrl || !data.webApprovalRef)) {
      fail(path, 'demoApproved', 'requires a game demo URL and tracked Web approval');
    }
    asset(data.heroAsset, path, 'heroAsset');
    asset(data.seo.ogImage, path, 'seo.ogImage');
    for (const id of data.gallery) asset(id, path, 'gallery');
    for (const feature of data.features) asset(feature.assetId, path, 'features.assetId');
  }

  for (const pair of posts.values()) {
    const entry = pair.ja ?? pair.en!;
    if (release && entry.data.important && entry.data.publication === 'ready'
      && !languages.every((lang) => pair[lang]?.data.localeReady)) {
      fail(entry.path, 'localeReady', 'important posts require approved Japanese and English versions for release');
    }
  }
  for (const { path, data } of input.posts) {
    requireReadyApproval(data, path);
    if (data.publication === 'ready' && !data.publishDate) fail(path, 'publishDate', 'required for ready content');
    if (data.updatedDate && (!data.publishDate || data.updatedDate < data.publishDate || data.updatedDate > today)) {
      fail(path, 'updatedDate', 'must be between the publication date and build date');
    }
    if (release && data.publication === 'ready' && data.publishDate && data.publishDate > today) {
      fail(path, 'publishDate', 'future publication dates are not supported');
    }
    gameRef(data.gameSlug, path, 'gameSlug', data.publication === 'ready');
    asset(data.featuredImage, path, 'featuredImage');
    asset(data.seo.ogImage, path, 'seo.ogImage');
  }

  const settingsPath = 'src/content/settings/site.json';
  gameRef(input.settings.featuredGameSlug, settingsPath, 'featuredGameSlug', true);
  const invalidAsset = invalidSiteAsset(input.settings, media);
  if (invalidAsset) fail(settingsPath, invalidAsset.field, `missing, unapproved or ineligible asset ${invalidAsset.id}`);

  const faqPath = 'src/content/support/faq.json';
  const faq = uniqueBy(input.faq, (item) => item.id, faqPath, 'id');
  for (const item of faq.values()) {
    const path = `${faqPath}:${item.id}`;
    requireReadyApproval(item, path);
    gameRef(item.gameSlug, path, 'gameSlug', item.publication === 'ready');
    if (item.updatedDate && item.updatedDate > today) fail(path, 'updatedDate', 'must not be after the build date');
  }

  for (const { path, data } of input.legal) {
    requireReadyApproval(data, path);
    if (data.revisedDate > today) fail(path, 'revisedDate', 'must not be after the build date');
    asset(data.seo.ogImage, path, 'seo.ogImage');
  }
  if (release) {
    if (![...games.values()].some((pair) => pair.ja?.data.publication === 'ready')) {
      fail('src/content/games', 'publication', 'release requires at least one approved bilingual game');
    }
    if (!languages.every((lang) => legal[lang]?.data.publication === 'ready')) {
      fail('src/content/legal', 'publication', 'release requires approved Japanese and English privacy pages');
    }
  }

  return { options, games, posts, legal, settings: input.settings, faq: [...faq.values()], media };
}
