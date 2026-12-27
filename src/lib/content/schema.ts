import { z } from 'astro/zod';
import { isSlug } from '../routing.ts';
import { isInternalLink } from './links.ts';

const schemaVersion = z.literal(1);
const publication = z.enum(['draft', 'ready']);
const approvalRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/);
const slug = z.string().refine(isSlug, 'Invalid slug (lowercase ASCII, max. 80 characters)');
const order = z.number().int().nonnegative();
const boolean = z.boolean();

function text(max: number, multiline = false, allowEmpty = false) {
  return z.string().refine((value) => {
    if (value === '' && allowEmpty) return true;
    const controls = multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
    return value.trim().length > 0 && Array.from(value).length <= max
      && !controls.test(value) && !/[<>]/.test(value);
  }, `Expected plain text of at most ${max} characters`);
}

function bilingual(max: number, multiline = false, allowEmpty = false) {
  const field = text(max, multiline, allowEmpty);
  return z.strictObject({ ja: field, en: field });
}

export function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const isoDate = z.string().refine(isIsoDate, 'Expected a valid YYYY-MM-DD date');
const title = text(120);
const summary = text(300);
const uri = z.string().min(1).max(500).nullish();

const publishable = { publication, webApprovalRef: approvalRef.optional() };
const seo = z.strictObject({ title: text(80), description: text(200), ogImage: slug.optional() });

export const gameShared = z.strictObject({
  schemaVersion,
  ...publishable,
  sortOrder: order,
  status: z.enum(['development', 'announced', 'released', 'on_sale']),
  platformLabelCode: z.enum(['steam_planned', 'steam']),
  steamUrl: uri,
  demoUrl: uri,
  demoApproved: boolean.default(false),
  releaseDate: isoDate.optional(),
  theme: z.enum(['brand', 'the-last-world']),
  heroAsset: slug.optional(),
  gallery: z.array(slug).refine((ids) => new Set(ids).size === ids.length, 'Duplicate gallery ID'),
});

export const gameSchema = gameShared.extend({
  title,
  genre: title,
  summary,
  storyHeading: text(80).optional(),
  features: z.array(z.strictObject({ title: text(80), description: summary, assetId: slug.optional() })).max(8),
  seo,
});

export const postShared = z.strictObject({
  schemaVersion,
  ...publishable,
  type: z.enum(['announcement', 'devlog', 'update']),
  important: boolean,
  gameSlug: slug.optional(),
  publishDate: isoDate.optional(),
  updatedDate: isoDate.optional(),
  featuredImage: slug.optional(),
});

export const postSchema = postShared.extend({ localeReady: boolean, title, excerpt: summary, seo });

export const settingsSchema = z.strictObject({
  schemaVersion,
  siteName: z.literal('LATEED GAMES'),
  defaultLocale: z.literal('ja'),
  featuredGameSlug: slug.optional(),
  brandIntro: bilingual(300),
  footerText: bilingual(300).optional(),
  socialLinks: z.array(z.strictObject({ kind: slug, url: z.string().min(1), label: bilingual(80) })),
  contact: z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('preparing') }),
    z.strictObject({
      state: z.literal('available'),
      email: z.email().regex(/^[a-z0-9._+-]+@[a-z0-9.-]+$/i),
      webApprovalRef: approvalRef,
    }),
  ]),
});

export const faqSchema = z.strictObject({
  schemaVersion,
  items: z.array(z.strictObject({
    id: slug,
    gameSlug: slug.optional(),
    order,
    ...publishable,
    question: bilingual(200),
    answer: bilingual(3000, true),
    updatedDate: isoDate.optional(),
    link: z.strictObject({
      label: bilingual(80),
      path: bilingual(500).refine(({ ja, en }) => [ja, en].every(isInternalLink), 'Expected site links'),
    }).optional(),
  })),
});

export const mediaExtPattern = /\.(png|jpe?g|webp|avif)$/;
const mediaPath = z.string().max(240).regex(/^\/media\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.(?:png|jpe?g|webp|avif)$/);
export const mediaSchema = z.strictObject({
  schemaVersion,
  items: z.array(z.strictObject({
    id: slug,
    path: mediaPath,
    kind: z.enum(['logo', 'concept', 'screenshot', 'illustration', 'videoPoster']),
    width: z.number().int().positive().max(10000),
    height: z.number().int().positive().max(10000),
    caption: bilingual(300),
    alt: bilingual(300, false, true).refine(({ ja, en }) => (ja === '') === (en === ''), 'Decorative alt must be empty in both languages'),
    licenseRecordId: approvalRef,
    githubApproved: boolean,
    webApproved: boolean,
    githubApprovalRef: approvalRef,
    webApprovalRef: approvalRef,
  })),
});

export const legalSchema = z.strictObject({ schemaVersion, ...publishable, title, revisedDate: isoDate, seo });

export type GameData = z.infer<typeof gameSchema>;
export type PostData = z.infer<typeof postSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type FaqItem = z.infer<typeof faqSchema>['items'][number];
export type MediaItem = z.infer<typeof mediaSchema>['items'][number];
export type LegalData = z.infer<typeof legalSchema>;
export type TextSEO = z.infer<typeof seo>;
