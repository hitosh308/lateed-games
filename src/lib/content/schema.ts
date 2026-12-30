import { z } from 'astro/zod';
import { isSlug } from '../routing.ts';
import { isInternalLink, isNewsExternalUrl, socialKinds, socialProfileKey } from './links.ts';
import { captionLimit, imageLimit, trailerLimit } from './media-inspection.ts';

import { isFaviconPng } from './site-settings.ts';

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

export const newsExternalLinksSchema = z.array(z.strictObject({
  url: z.string().max(2048).refine(isNewsExternalUrl, 'Expected a safe HTTPS news URL'),
  webApprovalRef: approvalRef,
})).max(30).refine(
  (links) => new Set(links.map(({ url }) => url)).size === links.length,
  'Duplicate external URL',
);

export const postSchema = postShared.extend({
  localeReady: boolean, title, excerpt: summary, seo, externalLinks: newsExternalLinksSchema.optional(),
});

export const settingsSchema = z.strictObject({
  schemaVersion,
  siteName: z.literal('LATEED GAMES'),
  defaultLocale: z.literal('ja'),
  featuredGameSlug: slug.optional(),
  brandIntro: bilingual(300),
  footerText: bilingual(300).optional(),
  socialLinks: z.array(z.strictObject({
    kind: z.enum(socialKinds),
    url: z.string().max(500),
    label: bilingual(80),
    enabled: boolean,
    webApprovalRef: approvalRef,
  })).superRefine((links, context) => {
    const seen = new Set<string>();
    for (const [index, { kind, url }] of links.entries()) {
      const profile = socialProfileKey(kind, url);
      const path = [index, 'url'];
      if (!profile) {
        context.addIssue({ code: 'custom', path, message: 'Expected an HTTPS profile URL for the selected social service' });
        continue;
      }
      if (seen.has(profile)) {
        context.addIssue({ code: 'custom', path, message: 'Duplicate social profile' });
      }
      seen.add(profile);
    }
  }),
  homeLogo: slug.optional(),
  footerLogo: slug.optional(),
  favicon: slug.optional(),
  defaultOgImage: slug.optional(),
  homeSeo: z.strictObject({ title: bilingual(80), description: bilingual(200) }).optional(),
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

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const byteRecord = (limit: number) => z.strictObject({ sha256, size: z.number().int().positive().max(limit) });
export const mediaSubmissionSchema = z.strictObject({
  approvedBy: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
  recordedAt: z.iso.datetime(),
  githubApproved: z.literal(true),
  webApproved: z.literal(true),
  githubApprovalRef: approvalRef,
  webApprovalRef: approvalRef,
});

export const mediaExtPattern = /\.(png|jpe?g|webp|avif)$/;
const mediaPath = z.string().max(240).regex(/^\/media\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.(?:png|jpe?g|webp|avif)$/);
export const mediaSchema = z.strictObject({
  schemaVersion,
  items: z.array(z.strictObject({
    id: slug,
    path: mediaPath,
    kind: z.enum(['logo', 'concept', 'screenshot', 'illustration', 'videoPoster', 'favicon']),
    width: z.number().int().positive().max(10000),
    height: z.number().int().positive().max(10000),
    caption: bilingual(300),
    alt: bilingual(300, false, true).refine(({ ja, en }) => (ja === '') === (en === ''), 'Decorative alt must be empty in both languages'),
    licenseRecordId: approvalRef,
    githubApproved: boolean,
    webApproved: boolean,
    githubApprovalRef: approvalRef,
    webApprovalRef: approvalRef,
    inspection: byteRecord(imageLimit).extend({
      format: z.enum(['jpeg', 'png', 'webp']),
      approvedBy: mediaSubmissionSchema.shape.approvedBy,
      recordedAt: mediaSubmissionSchema.shape.recordedAt,
    }).optional(),
  }).refine(({ id, path, inspection, githubApproved, webApproved }) => {
    if (!inspection) return !path.startsWith('/media/cms/');
    const extension = inspection.format === 'jpeg' ? 'jpg' : inspection.format;
    return githubApproved && webApproved && path === `/media/cms/${id}.${extension}`;
  }, 'Invalid CMS media path, inspection or approval').refine(({ kind, inspection, width, height }) =>
    kind !== 'favicon' || !!inspection && isFaviconPng(inspection.format, width, height),
  'Favicon must be an inspected square PNG')),
});

export const trailerCatalogSchema = z.record(slug, z.strictObject({
  src: z.templateLiteral(['/trailers/', z.string(), '.', z.enum(['mp4', 'webm'])]),
  posterAsset: slug,
  webApprovalRef: approvalRef,
  durationSeconds: z.number().int().positive(),
  captions: z.strictObject({
    ja: z.templateLiteral(['/trailers/', z.string(), '.vtt']),
    en: z.templateLiteral(['/trailers/', z.string(), '.vtt']),
  }),
  burnedInCaptionLanguage: z.enum(['ja', 'en']).optional(),
  description: bilingual(1500, true).optional(),
  submission: mediaSubmissionSchema.extend({
    licenseRecordId: approvalRef,
    files: z.strictObject({ video: byteRecord(trailerLimit), ja: byteRecord(captionLimit), en: byteRecord(captionLimit) }),
  }).optional(),
})).superRefine((catalog, context) => {
  const hashes = new Set<string>();
  for (const [slug, entry] of Object.entries(catalog)) {
    const root = `/trailers/${slug}/`;
    const { src, captions, submission } = entry;
    const issue = () => context.addIssue({ code: 'custom', path: [slug], message: 'Invalid trailer paths, duplicate video or approval' });
    if (submission) {
      const hash = submission.files.video.sha256;
      if (src !== root + hash + '.mp4' || captions.ja !== root + hash + '-ja.vtt'
        || captions.en !== root + hash + '-en.vtt' || entry.webApprovalRef !== submission.webApprovalRef
        || !entry.description || hashes.has(hash) || submission.files.ja.sha256 === submission.files.en.sha256) issue();
      hashes.add(hash);
    } else if (!/^[a-z0-9][a-z0-9_-]*\.(mp4|webm)$/.test(src.slice(root.length)) || !src.startsWith(root)
      || !Object.values(captions).every(path => path.startsWith(root) && /^[a-z0-9][a-z0-9_-]*\.vtt$/.test(path.slice(root.length)))
      || captions.ja === captions.en) issue();
  }
});
export type TrailerCatalog = z.infer<typeof trailerCatalogSchema>;

export const legalSchema = z.strictObject({ schemaVersion, ...publishable, title, revisedDate: isoDate, seo });

export type GameData = z.infer<typeof gameSchema>;
export type PostData = z.infer<typeof postSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type FaqItem = z.infer<typeof faqSchema>['items'][number];
export type MediaItem = z.infer<typeof mediaSchema>['items'][number];
export type LegalData = z.infer<typeof legalSchema>;
export type TextSEO = z.infer<typeof seo>;
