import { expect, test } from '@playwright/test';
import { messages } from '../../src/i18n/index.ts';
import { socialProfileKey } from '../../src/lib/content/links.ts';
import { mediaSchema, settingsSchema } from '../../src/lib/content/schema.ts';
import { validateContent } from '../../src/lib/content/validate.ts';
import { getBrandLogo, getSettings } from '../../src/lib/content/views.ts';
import { makePageMeta } from '../../src/lib/seo.ts';
import { fixtureInput, gamePair, postFile, releaseOptions } from '../fixtures/foundation.ts';
import { fixtureImage } from '../fixtures/isolated-media.ts';

const social = {
  kind: 'x', url: 'https://x.com/web019_fixture', enabled: true,
  label: { ja: '隔離テスト', en: 'Isolated fixture' }, webApprovalRef: 'FIXTURE-WEB',
} as const;

test('WEB-019 validates approved profile links even when listing is off, and requires all four SEO values', () => {
  const { settings } = fixtureInput();
  expect(settingsSchema.parse({ ...settings, socialLinks: [social] }).socialLinks).toEqual([social]);
  expect(socialProfileKey('instagram', 'https://www.instagram.com/web019_fixture/')).toBe('instagram:/web019_fixture');
  expect(socialProfileKey('youtube', 'https://www.youtube.com/@web019_fixture')).toBe('youtube:/@web019_fixture');
  expect(socialProfileKey('bluesky', 'https://bsky.app/profile/web019-fixture.bsky.social')).toBe('bluesky:/profile/web019-fixture.bsky.social');
  for (const url of [
    'http://x.com/web019_fixture', 'https://x.com.example.invalid/web019_fixture',
    'https://x.com@other.invalid/web019_fixture', 'https://x.com:443/web019_fixture',
    'https://x.com/web019_fixture?', 'https://x.com/web019_fixture#', 'https://x.com/web019_fixture/status/1',
    'https://x.com/intent', 'https://x.com/%77eb019_fixture', 'https://x.com/a/../web019_fixture',
  ]) {
    expect(settingsSchema.safeParse({ ...settings, socialLinks: [{ ...social, enabled: false, url }] }).success, url).toBe(false);
  }
  for (const invalid of [
    { kind: 'unsupported' }, { kind: 'youtube' }, { webApprovalRef: undefined },
    { webApprovalRef: 'invalid reference' }, { label: { ja: '日本語のみ' } }, { enabled: 'true' },
  ]) {
    expect(settingsSchema.safeParse({ ...settings, socialLinks: [{ ...social, ...invalid }] }).success).toBe(false);
  }
  expect(settingsSchema.safeParse({ ...settings, homeSeo: { title: { ja: '日本語', en: 'English' } } }).success).toBe(false);
});

test('WEB-019-FIX01 compares supported profile URL forms without conflating distinct accounts', () => {
  const { settings } = fixtureInput();
  for (const [kind, url, duplicate] of [
    ['x', social.url, social.url],
    ['x', social.url, 'https://twitter.com/WEB019_FIXTURE/'],
    ['instagram', 'https://www.instagram.com/web019_fixture', 'https://instagram.com/WEB019_FIXTURE/'],
    ['youtube', 'https://www.youtube.com/@web019_fixture', 'https://youtube.com/@WEB019_FIXTURE/'],
    ['youtube', 'https://www.youtube.com/channel/UCAbcdefghijklmnopqrstuv', 'https://youtube.com/channel/UCAbcdefghijklmnopqrstuv/'],
    ['bluesky', 'https://bsky.app/profile/web019-fixture.bsky.social', 'https://bsky.app/profile/web019-fixture.bsky.social/'],
  ] as const) {
    const socialLinks = [{ ...social, kind, url }, { ...social, kind, url: duplicate, enabled: false }];
    const result = settingsSchema.safeParse({ ...settings, socialLinks });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['socialLinks', 1, 'url'], message: 'Duplicate social profile' }),
    ]);
  }
  const socialLinks = [
    social, { ...social, url: 'https://x.com/web019_second' },
    { ...social, kind: 'youtube', url: 'https://youtube.com/channel/UCAbcdefghijklmnopqrstuv' },
    { ...social, kind: 'youtube', url: 'https://youtube.com/channel/UCabcdefghijklmnopqrstuv' },
  ];
  expect(settingsSchema.parse({ ...settings, socialLinks }).socialLinks).toEqual(socialLinks);
});

test('WEB-019 preserves defaults, resolves OGP priority and rejects invalid media references', () => {
  const input = fixtureInput();
  const media = [
    fixtureImage('brand-logo-navy', 'logo'), fixtureImage('brand-logo-ivory', 'logo'), fixtureImage('new-logo', 'logo'),
    fixtureImage('default-og', 'illustration'), fixtureImage('featured', 'concept'), fixtureImage('page-og', 'screenshot'),
  ];
  const initial = validateContent({ ...input, media }, releaseOptions);
  const home = { kind: 'home', lang: 'en' } as const;
  expect(makePageMeta(home, initial, 'release')).toMatchObject({
    description: messages.en.descriptions.home,
    ogImage: { url: 'https://lateed-games.com/media/brand-logo-navy.png' },
  });
  expect(getBrandLogo('homeLogo', 'en', initial)?.path).toBe('/media/brand-logo-ivory.png');
  expect(getSettings('en', initial).socialLinks).toEqual([]);
  expect(initial.settings.favicon).toBeUndefined();

  const homeSeo = { title: { ja: '設定タイトル', en: 'Configured title' }, description: { ja: '設定説明', en: 'Configured description' } };
  const settings = { ...input.settings, defaultOgImage: 'default-og', footerLogo: 'new-logo', homeSeo, socialLinks: [social] };
  const content = validateContent({
    ...input, media, settings,
    games: gamePair('fixture-game', { heroAsset: 'featured', seo: { title: 'Game', description: 'Game', ogImage: 'page-og' } }),
    posts: [postFile('en', 'fixture-post', { featuredImage: 'featured' })],
  }, releaseOptions);
  expect(makePageMeta(home, content, 'release')).toMatchObject({
    title: 'Configured title | LATEED GAMES', description: 'Configured description',
    ogImage: { url: 'https://lateed-games.com/media/default-og.png' },
  });
  expect(makePageMeta({ kind: 'game', slug: 'fixture-game', lang: 'en' }, content, 'release').ogImage?.url).toContain('/page-og.png');
  expect(makePageMeta({ kind: 'post', slug: 'fixture-post', lang: 'en' }, content, 'release').ogImage?.url).toContain('/featured.png');
  expect(makePageMeta(home, { ...content, settings: { ...settings, defaultOgImage: undefined } }, 'release').ogImage?.url).toContain('/new-logo.png');
  expect(getSettings('ja', content).socialLinks).toEqual([{ href: social.url, label: social.label.ja }]);

  for (const [field, id] of [['homeLogo', 'default-og'], ['favicon', 'new-logo'], ['defaultOgImage', 'absent']]) {
    expect(() => validateContent({ ...input, media, settings: { ...settings, [field!]: id } }, releaseOptions))
      .toThrow(`[${field}]`);
  }
  const icon = { ...fixtureImage('icon', 'favicon'), width: 64, height: 64, path: '/media/cms/icon.png',
    inspection: { format: 'png', size: 100, sha256: 'a'.repeat(64), approvedBy: 'fixture', recordedAt: '2026-06-01T00:00:00Z' } };
  expect(mediaSchema.safeParse({ schemaVersion: 1, items: [icon] }).success).toBe(true);
  expect(mediaSchema.safeParse({ schemaVersion: 1, items: [{ ...icon, height: 32 }] }).success).toBe(false);
  expect(mediaSchema.safeParse({ schemaVersion: 1, items: [{ ...icon, webApproved: false }] }).success).toBe(false);
  expect(mediaSchema.safeParse({ schemaVersion: 1, items: [{ ...icon, path: '/media/cms/icon.jpg',
    inspection: { ...icon.inspection, format: 'jpeg' } }] }).success).toBe(false);
});
