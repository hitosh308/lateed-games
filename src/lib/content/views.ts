import { alternateLanguage, type Language } from '../../i18n/index.ts';
import { routePath } from '../routing.ts';
import { getGameCTA } from './cta.ts';
import type { FaqItem, GameData, MediaItem, PostData, Settings, TextSEO } from './schema.ts';
import type { Localized, SiteContent } from './validate.ts';

type Publication = GameData['publication'];
function visible(record: { publication: Publication }, content: SiteContent) {
  return content.options.mode === 'preview' || record.publication === 'ready';
}

function bySlug(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface MediaView {
  path: string;
  width: number;
  height: number;
  kind: MediaItem['kind'];
  alt: string;
  caption: string;
}

export function getMedia(assetId: string | undefined, lang: Language, content: SiteContent): MediaView | undefined {
  const asset = assetId === undefined ? undefined : content.media.get(assetId);
  if (!asset?.githubApproved || !asset.webApproved) return;
  const { path, width, height, kind, alt, caption } = asset;
  return { path, width, height, kind, alt: alt[lang], caption: caption[lang] };
}

export function getBrandLogo(field: 'homeLogo' | 'footerLogo', lang: Language, content: SiteContent) {
  const fallback = field === 'homeLogo' ? 'brand-logo-ivory' : 'brand-logo-navy';
  const logo = getMedia(content.settings[field] ?? fallback, lang, content);
  return logo?.kind === 'logo' ? logo : undefined;
}

export interface GameSummary {
  slug: string;
  lang: Language;
  title: string;
  genre: string;
  summary: string;
  status: GameData['status'];
  publication: Publication;
  hero?: MediaView;
  cta: ReturnType<typeof getGameCTA>;
  detailPath: string;
}

export interface GameDetail<Body> extends GameSummary {
  renderedStory: Body;
  storyHeading?: string;
  featureViews: readonly { title: string; description: string; media?: MediaView }[];
  gallery: readonly MediaView[];
  relatedPosts: readonly PostSummary[];
  seo: TextSEO;
  releaseInfo: { platformLabelCode: GameData['platformLabelCode']; releaseDate?: string };
  theme: GameData['theme'];
  alternatePath?: string;
}

function gameSummary<Body>(entry: Localized<GameData, Body>, content: SiteContent): GameSummary {
  const { slug, lang, data } = entry;
  const { title, genre, summary, status, publication } = data;
  return {
    slug, lang, title, genre, summary, status, publication,
    hero: getMedia(data.heroAsset, lang, content),
    cta: getGameCTA({ ...data, slug }, lang),
    detailPath: routePath(lang, 'game', slug),
  };
}

export function getGames(lang: Language, content: SiteContent): readonly GameSummary[] {
  return [...content.games.values()]
    .flatMap((pair) => {
      const entry = pair[lang];
      return entry && visible(entry.data, content) ? [entry] : [];
    })
    .sort((a, b) => a.data.sortOrder - b.data.sortOrder || bySlug(a.slug, b.slug))
    .map((entry) => gameSummary(entry, content));
}

export function getGame<Body>(lang: Language, slug: string, content: SiteContent<Body>): GameDetail<Body> | undefined {
  const pair = content.games.get(slug);
  const entry = pair?.[lang];
  if (!entry || !visible(entry.data, content)) return;
  const { data } = entry;
  const other = pair?.[alternateLanguage[lang]];
  return {
    ...gameSummary(entry, content),
    renderedStory: entry.body,
    storyHeading: data.storyHeading,
    featureViews: data.features.map(({ title, description, assetId }) => ({
      title, description, media: getMedia(assetId, lang, content),
    })),
    gallery: data.gallery.flatMap((id) => {
      const media = getMedia(id, lang, content);
      return media ? [media] : [];
    }),
    relatedPosts: getRelatedPosts(lang, slug, content, 3),
    seo: data.seo,
    releaseInfo: { platformLabelCode: data.platformLabelCode, releaseDate: data.releaseDate },
    theme: data.theme,
    alternatePath: other && visible(other.data, content) ? routePath(other.lang, 'game', slug) : undefined,
  };
}

export interface PostSummary {
  slug: string;
  lang: Language;
  title: string;
  excerpt: string;
  publication: Publication;
  type: PostData['type'];
  date?: string;
  image?: MediaView;
  gameRef?: string;
  detailPath: string;
}

export interface PostDetail<Body> extends PostSummary {
  renderedBody: Body;
  updatedDate?: string;
  seo: TextSEO;
  related: readonly PostSummary[];
  alternatePath: string;
}

interface PostFilters { type?: PostData['type']; gameSlug?: string; limit?: number }

function visiblePost(entry: Localized<PostData, unknown> | undefined, content: SiteContent) {
  return entry && entry.data.localeReady && visible(entry.data, content);
}

function postSummary<Body>(entry: Localized<PostData, Body>, content: SiteContent): PostSummary {
  const { slug, lang, data } = entry;
  return {
    slug, lang, title: data.title, excerpt: data.excerpt, publication: data.publication, type: data.type,
    date: data.publishDate,
    image: getMedia(data.featuredImage, lang, content),
    gameRef: data.gameSlug,
    detailPath: routePath(lang, 'post', slug),
  };
}

export function getPosts(lang: Language, content: SiteContent, filters: PostFilters = {}): readonly PostSummary[] {
  const entries = [...content.posts.values()]
    .flatMap((pair) => {
      const entry = pair[lang];
      return entry && visiblePost(entry, content) ? [entry] : [];
    })
    .filter(({ data }) => (!filters.type || data.type === filters.type) && (!filters.gameSlug || data.gameSlug === filters.gameSlug))
    .sort((a, b) => bySlug(b.data.publishDate ?? '', a.data.publishDate ?? '') || bySlug(a.slug, b.slug));
  return entries.slice(0, filters.limit === undefined ? entries.length : Math.max(0, filters.limit))
    .map((entry) => postSummary(entry, content));
}

export function getLatestPosts(lang: Language, content: SiteContent): readonly PostSummary[] {
  return getPosts(lang, content, { limit: 3 });
}

export type PostResult<Body> =
  | { kind: 'published'; post: PostDetail<Body> }
  | { kind: 'untranslated'; sourcePath: string; sourceLang: Language }
  | { kind: 'missing' };

export function getPost<Body>(lang: Language, slug: string, content: SiteContent<Body>): PostResult<Body> {
  const pair = content.posts.get(slug);
  const entry = pair?.[lang];
  const sourceLang = alternateLanguage[lang];
  if (!entry || !visiblePost(entry, content)) {
    if (visiblePost(pair?.[sourceLang], content)) {
      return { kind: 'untranslated', sourcePath: routePath(sourceLang, 'post', slug), sourceLang };
    }
    return { kind: 'missing' };
  }
  return {
    kind: 'published',
    post: {
      ...postSummary(entry, content),
      renderedBody: entry.body,
      updatedDate: entry.data.updatedDate,
      seo: entry.data.seo,
      related: entry.data.gameSlug
        ? getRelatedPosts(lang, entry.data.gameSlug, content, 4).filter((post) => post.slug !== slug).slice(0, 3)
        : [],
      alternatePath: routePath(sourceLang, 'post', slug),
    },
  };
}

export function getRelatedPosts(lang: Language, gameSlug: string, content: SiteContent, limit: number) {
  return getPosts(lang, content, { gameSlug, limit });
}

interface FaqView {
  id: string;
  question: string;
  answer: string;
  publication: Publication;
  gameSlug?: string;
  updatedDate?: string;
  link?: { label: string; href: string };
}

export function getFAQ(lang: Language, content: SiteContent, gameSlug?: string): readonly FaqView[] {
  return content.faq
    .filter((item) => visible(item, content) && (!gameSlug || item.gameSlug === gameSlug))
    .sort((a, b) => a.order - b.order || bySlug(a.id, b.id))
    .map(({ id, question, answer, gameSlug, publication, updatedDate, link }: FaqItem) => ({
      id, question: question[lang], answer: answer[lang], gameSlug, publication, updatedDate,
      link: link && { label: link.label[lang], href: link.path[lang] },
    }));
}

export function getContact(content: SiteContent) {
  const { contact } = content.settings;
  if (contact.state === 'preparing') return contact;
  const [mailbox, domain] = contact.email.split('@');
  return { state: contact.state, email: contact.email, href: `mailto:${encodeURIComponent(mailbox)}@${domain}` };
}

export interface SiteSettingsView {
  siteName: Settings['siteName'];
  brandIntro: string;
  footerText?: string;
  featuredGameSlug?: string;
  socialLinks: readonly { href: string; label: string }[];
}

export function getSettings(lang: Language, content: SiteContent): SiteSettingsView {
  return {
    siteName: content.settings.siteName,
    brandIntro: content.settings.brandIntro[lang],
    footerText: content.settings.footerText?.[lang],
    featuredGameSlug: content.settings.featuredGameSlug,
    socialLinks: content.settings.socialLinks
      .filter(({ enabled }) => enabled)
      .map(({ url, label }) => ({ href: url, label: label[lang] })),
  };
}

export function getPrivacy<Body>(lang: Language, content: SiteContent<Body>) {
  const entry = content.legal[lang];
  if (entry?.data.publication !== 'ready') return;
  return { title: entry.data.title, revisedDate: entry.data.revisedDate, seo: entry.data.seo, renderedBody: entry.body };
}
