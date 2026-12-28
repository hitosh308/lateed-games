import { createHash } from 'node:crypto';
import { satteri } from '@astrojs/markdown-satteri';
import { expect, test } from '@playwright/test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { messages } from '../../src/i18n/index.ts';
import { preferredLanguage } from '../../src/i18n/preference.ts';
import { readBuildOptions } from '../../src/lib/content/build-mode.ts';
import { getGameCTA } from '../../src/lib/content/cta.ts';
import { isDemoUrl, isInternalLink, isSteamUrl } from '../../src/lib/content/links.ts';
import { verifyPublicFiles } from '../../src/lib/content/media-files.ts';
import { gameSchema, isIsoDate, mediaSchema } from '../../src/lib/content/schema.ts';
import { markdownId, markdownRules, readStrictJson } from '../../src/lib/content/sources.ts';
import { validateContent } from '../../src/lib/content/validate.ts';
import { getContact, getFAQ, getGame, getGames, getLatestPosts, getPost, getPosts, getPrivacy } from '../../src/lib/content/views.ts';
import { routePath } from '../../src/lib/routing.ts';
import { getLanguageSwitch, getLocaleAlternates, makePageMeta } from '../../src/lib/seo.ts';
import { fixtureInput, gamePair, postFile, previewOptions, releaseOptions } from '../fixtures/foundation.ts';

test('W7-D01 resolves bilingual pairs, routes and Markdown handles', () => {
  const site = validateContent(fixtureInput(), releaseOptions);
  const game = getGame('ja', 'fixture-game', site);
  expect(game).toMatchObject({
    detailPath: '/ja/games/fixture-game/', alternatePath: '/en/games/fixture-game/',
    renderedStory: 'Fixture story', status: 'development', title: 'テスト作品',
  });
  expect(getGame('en', 'fixture-game', site)?.status).toBe(game?.status);
  expect(getPost('ja', 'paired', site)).toMatchObject({ kind: 'published', post: {
    detailPath: '/ja/news/paired/', renderedBody: 'Fixture post', alternatePath: '/en/news/paired/',
  } });
  expect(getPrivacy('en', site)?.renderedBody).toBe('Fixture law');
});

test('W7-D02 rejects invalid slugs, fields, types, duplicate keys and calendar dates', () => {
  expect(markdownId('games', 'ja/a-' + 'b'.repeat(78) + '.md')).toHaveLength(83);
  for (const id of ['ja/' + 'a'.repeat(81) + '.md', 'en/UPPER.md', 'en/a--b.md', 'es/a.md', 'ja/a/index.md', 'ja/site.mdx']) {
    expect(() => markdownId('games', id)).toThrow('valid-slug');
  }
  for (const date of ['2026-02-29', '2026-04-31', '2026-1-01', '0000-01-01']) expect(isIsoDate(date)).toBe(false);
  expect(isIsoDate('2028-02-29')).toBe(true);
  expect(gameSchema.safeParse({ ...gamePair()[0].data, extra: 'unexpected' }).success).toBe(false);
  expect(gameSchema.safeParse({ ...gamePair()[0].data, sortOrder: '1' }).success).toBe(false);
  expect(gameSchema.safeParse({ ...gamePair()[0].data, gallery: ['a', 'a'] }).success).toBe(false);
  expect(gameSchema.safeParse({ ...gamePair()[0].data, title: 'x'.repeat(121) }).success).toBe(false);
  expect(() => readStrictJson('{"a":{"x":1,"\\u0078":2}}', 'data.json')).toThrow('duplicate JSON key');
  expect(() => readStrictJson('{"a":1,}', 'data.json')).toThrow('invalid JSON');
  expect(() => readStrictJson('{"a":/* silent */1}', 'data.json')).toThrow('invalid JSON');
  expect(() => routePath('ja', 'game', 'bad/slug')).toThrow('Invalid route slug');
  expect(routePath('ja', 'game', 'index')).toBe('/ja/games/index/');
  const input = fixtureInput();
  expect(() => validateContent({ ...input, games: [...input.games, input.games[0]] }, previewOptions)).toThrow('duplicate language');
});

test('W7-D03 fails closed on shared metadata disagreement', () => {
  const input = fixtureInput();
  const [ja, en] = gamePair();
  for (const field of ['status', 'webApprovalRef', 'heroAsset', 'sortOrder'] as const) {
    const game = { ...en, data: { ...en.data, [field]: 'different' } };
    expect(() => validateContent({ ...input, games: [ja, game] }, previewOptions)).toThrow(`[${field}]`);
  }
  expect(() => validateContent({ ...input, posts: [
    postFile('en', 'paired'), postFile('ja', 'paired', { publishDate: '2026-06-01' }),
  ] }, releaseOptions)).toThrow('[publishDate]');
});

test('W7-D04 enforces translations and approvals with an ordinary article fallback', () => {
  const input = fixtureInput();
  expect(() => validateContent({ ...input, games: gamePair().slice(0, 1) }, releaseOptions)).toThrow('Japanese and English pair');
  expect(() => validateContent({ ...input, games: gamePair('fixture', { webApprovalRef: undefined }) }, releaseOptions)).toThrow('[webApprovalRef]');
  expect(() => validateContent({ ...input, posts: [postFile('en', 'urgent', { important: true })] }, releaseOptions)).toThrow('[localeReady]');
  expect(() => validateContent({ ...input, legal: input.legal.slice(0, 1) }, releaseOptions)).toThrow('privacy pages');
  const site = validateContent({ ...input, posts: [
    ...input.posts, postFile('en', 'draft-only', { publication: 'draft' }),
    postFile('ja', 'english-only', { localeReady: false }),
  ] }, releaseOptions);
  expect(getPosts('ja', site).map(({ slug }) => slug)).toEqual(['paired']);
  expect(getPost('ja', 'english-only', site)).toEqual({
    kind: 'untranslated', sourceLang: 'en', sourcePath: '/en/news/english-only/',
  });
  expect(getPost('en', 'draft-only', site)).toEqual({ kind: 'missing' });
});

test('W7-D05 verifies URL rules and rejects Markdown AST nodes that cannot be published', async () => {
  for (const url of [
    'http://store.steampowered.com/app/123/', 'https://store.steampowered.com.evil.test/app/123/',
    'https://store.steampowered.com@evil.test/app/123/', 'https://store.steampowered.com:443/app/123/',
    'https://store.steampowered.com/app/123/?next=1', 'https://store.steampowered.com/app/%31/',
  ]) expect(isSteamUrl(url)).toBe(false);
  expect(isSteamUrl('https://store.steampowered.com/app/123/')).toBe(true);
  expect(isDemoUrl('https://play.lateed-games.com/fixture-game/demo/', 'fixture-game')).toBe(true);
  expect(isDemoUrl('https://play.lateed-games.com/different-game/', 'fixture-game')).toBe(false);
  expect(isInternalLink('//example.test/')).toBe(false);
  expect(isInternalLink('/en/games/index/#story')).toBe(true);

  const renderer = await satteri({ mdastPlugins: markdownRules }).createRenderer({ syntaxHighlight: false });
  for (const [markdown, error] of [
    ['<iframe src="https://example.test"></iframe>', 'Raw HTML'],
    ['Read <b>this</b>.', 'Raw HTML'],
    ['[bad](java&#x73;cript:alert%281%29)', 'allowlist'],
    ['[bad][ref]\n\n[ref]: https://evil.test/', 'allowlist'],
    ['![bad](/media/pixel.png)', 'registry field'],
    ['![bad][asset]\n\n[asset]: /en/', 'registry field'],
    ['# Extra H1', 'level 2'],
    ['v'.repeat(32001), '32,000'],
  ]) {
    await expect(renderer.render(markdown)).rejects.toThrow(error);
  }
  const rendered = await renderer.render('## Test\n\n`<em>code</em>` · [News](/en/news/)');
  expect(rendered.code).toContain('href="/en/news/"');
  expect(rendered.code).toContain('&lt;em&gt;code&lt;/em&gt;');
});

test('W7-D05/D06 verifies actual media, path, approval, and registration', async () => {
  const path = await mkdtemp(join(tmpdir(), 'web007b-media-'));
  const [asset] = mediaSchema.parse({ schemaVersion: 1, items: [{
    id: 'pixel', path: '/media/pixel.png', width: 2, height: 2, kind: 'illustration',
    caption: { ja: 'サンプル', en: 'Fixture' }, alt: { ja: '', en: '' }, licenseRecordId: 'fixture-license',
    githubApproved: true, webApproved: true, githubApprovalRef: 'fixture-git', webApprovalRef: 'fixture-web',
  }] }).items;
  for (const invalid of ['/media/../pixel.png', '//evil.test/pixel.png', '/media/active.svg', '/media/%2f.png']) {
    expect(mediaSchema.safeParse({ schemaVersion: 1, items: [{ ...asset, path: invalid }] }).success).toBe(false);
  }
  try {
    const mediaDir = join(path, 'media');
    const image = join(mediaDir, 'pixel.png');
    await mkdir(mediaDir);
    await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toFile(image);
    await expect(verifyPublicFiles(path, [asset])).resolves.toBeUndefined();
    await expect(verifyPublicFiles(path, [{ ...asset, width: 3 }])).rejects.toThrow('do not match');
    await expect(verifyPublicFiles(path, [{ ...asset, webApproved: false }])).rejects.toThrow('missing GitHub/Web approval');
    await expect(verifyPublicFiles(path, [{ ...asset, path: '/media/missing.png' }])).rejects.toThrow('unexpected file');
    await writeFile(image, 'not image');
    await expect(verifyPublicFiles(path, [asset])).rejects.toThrow('do not match');
    await rm(image);
    await expect(verifyPublicFiles(path, [asset])).rejects.toThrow('registered media file is missing');
    await symlink('/dev/null', image);
    await expect(verifyPublicFiles(path, [asset])).rejects.toThrow('unexpected file');
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});

test('preview accepts only the exact approved trailer files', async () => {
  const publicDir = await mkdtemp(join(tmpdir(), 'web009a-public-'));
  const path = '/trailers/fixture/en.vtt';
  const approvedBytes = 'WEBVTT\n';
  const approval = [{
    path, size: Buffer.byteLength(approvedBytes),
    sha256: createHash('sha256').update(approvedBytes).digest('hex'),
  }];
  try {
    await mkdir(join(publicDir, 'trailers/fixture'), { recursive: true });
    await writeFile(join(publicDir, path), approvedBytes);
    await expect(verifyPublicFiles(publicDir, [], approval)).resolves.toBeUndefined();
    await expect(verifyPublicFiles(publicDir, [])).rejects.toThrow('unexpected file');
    await writeFile(join(publicDir, path), 'TAMPER\n');
    await expect(verifyPublicFiles(publicDir, [], approval)).rejects.toThrow('do not match the approval record');
    await rm(join(publicDir, path));
    await expect(verifyPublicFiles(publicDir, [], approval)).rejects.toThrow('approved trailer file is missing');
    await symlink('/dev/null', join(publicDir, path));
    await expect(verifyPublicFiles(publicDir, [], approval)).rejects.toThrow('unexpected file');
  } finally {
    await rm(publicDir, { recursive: true, force: true });
  }
});

test('W7-D06 rejects missing relationships, images, unavailable Steam and invalid dates', () => {
  const input = fixtureInput();
  for (const [posts, error] of [
    [[postFile('en', 'missing-game', { gameSlug: 'absent' })], '[gameSlug]'],
    [[postFile('en', 'missing-image', { featuredImage: 'absent' })], '[featuredImage]'],
    [[postFile('en', 'future', { publishDate: '2026-06-02' })], '[publishDate]'],
    [[postFile('en', 'before', { updatedDate: '2026-05-01' })], '[updatedDate]'],
  ] as const) {
    expect(() => validateContent({ ...input, posts }, releaseOptions)).toThrow(error);
  }
  const announced = gamePair('fixture', { status: 'announced', platformLabelCode: 'steam' });
  expect(() => validateContent({ ...input, games: announced }, previewOptions)).not.toThrow();
  expect(() => validateContent({ ...input, games: announced }, releaseOptions)).toThrow('[steamUrl]');
  expect(() => validateContent({ ...input, games: gamePair('fixture', { releaseDate: '2026-07-01' }) }, previewOptions)).toThrow('[status]');
  expect(() => validateContent({ ...input, games: gamePair('fixture', {
    status: 'released', platformLabelCode: 'steam', steamUrl: 'https://store.steampowered.com/app/123/', releaseDate: '2026-07-01',
  }) }, releaseOptions)).toThrow('[releaseDate]');
  expect(() => validateContent({ ...input, games: gamePair('fixture', { demoApproved: true }) }, releaseOptions)).toThrow('[demoApproved]');
});

test('W7-D07 applies status-based and independently approved demo CTAs', () => {
  const game = { ...gamePair()[0].data, slug: 'fixture', steamUrl: 'https://store.steampowered.com/app/123/' };
  expect(getGameCTA(game, 'ja').primary).toEqual({ labelKey: 'readDevelopment', href: '/ja/news/', available: true, external: false });
  for (const [status, labelKey] of [['announced', 'steamWishlist'], ['released', 'steamPurchase'], ['on_sale', 'steamCheck']] as const) {
    expect(getGameCTA({ ...game, status }, 'en').primary).toMatchObject({ labelKey, available: true, external: true, href: game.steamUrl });
  }
  expect(getGameCTA({ ...game, status: 'released', publication: 'draft' }, 'en').primary).not.toHaveProperty('href');
  expect(getGameCTA({ ...game, status: 'released', steamUrl: null }, 'en').primary).toMatchObject({ available: false });
  const demoUrl = 'https://play.lateed-games.com/fixture/';
  expect(getGameCTA({ ...game, demoApproved: false, demoUrl }, 'en').secondary).toBeUndefined();
  expect(getGameCTA({ ...game, demoApproved: true, demoUrl: demoUrl + '..' }, 'en').secondary).toBeUndefined();
  expect(getGameCTA({ ...game, demoApproved: true, demoUrl }, 'en').secondary?.href).toBe(demoUrl);
});

test('W7-D08 handles empty lists, sorting, added games and latest article limits', () => {
  const input = fixtureInput();
  const empty = validateContent({ ...input, games: [], posts: [] }, previewOptions);
  expect(getGames('ja', empty)).toEqual([]);
  expect(getLatestPosts('en', empty)).toEqual([]);
  const site = validateContent({
    ...input, games: [...gamePair('zeta'), ...gamePair('beta'), ...gamePair('alpha', { sortOrder: 0 })],
    posts: [
      postFile('en', 'c'), postFile('en', 'b'), postFile('en', 'a'), postFile('en', 'd', { publishDate: '2026-06-01' }),
    ],
  }, previewOptions);
  expect(getGames('ja', site).map(({ slug }) => slug)).toEqual(['alpha', 'beta', 'zeta']);
  expect(getLatestPosts('en', site).map(({ slug }) => slug)).toEqual(['d', 'a', 'b']);
  expect(getPosts('en', site, { limit: 0 })).toEqual([]);
  expect(getPosts('en', site, { type: 'announcement' })).toEqual([]);
  expect(getFAQ('en', site)).toEqual([]);
  expect(getContact(site)).toEqual({ state: 'preparing' });
});

test('W7-D09 gates preview metadata, tests release metadata and uses JST', () => {
  const input = fixtureInput();
  const preview = validateContent(input, previewOptions);
  const release = validateContent(input, releaseOptions);
  const route = { kind: 'post', lang: 'en', slug: 'paired' } as const;
  expect(makePageMeta(route, preview, 'preview')).toMatchObject({ noindex: true, alternates: [] });
  expect(makePageMeta(route, release, 'release')).toMatchObject({
    noindex: false, canonical: 'https://lateed-games.com/en/news/paired/',
    alternates: [{ lang: 'ja', href: 'https://lateed-games.com/ja/news/paired/' }, { lang: 'en', href: 'https://lateed-games.com/en/news/paired/' }],
  });
  const source = { ...route, slug: 'english-only' };
  const untranslated = { ...source, lang: 'ja' as const };
  expect(makePageMeta(untranslated, release, 'release')).toMatchObject({ noindex: true, canonical: undefined, alternates: [] });
  expect(getLocaleAlternates(source, release)).toEqual([]);
  expect(getLanguageSwitch(source, release)).toBe('/ja/news/english-only/');
  expect(getLocaleAlternates({ kind: 'root' }, release).at(-1)).toEqual({ lang: 'x-default', href: 'https://lateed-games.com/' });
  expect(makePageMeta({ kind: '404' }, release, 'release').noindex).toBe(true);
  expect(readBuildOptions({}, new Date('2026-05-31T15:00:00Z'))).toEqual(previewOptions);
  expect(() => readBuildOptions({ SITE_BUILD_MODE: '' })).toThrow('SITE_BUILD_MODE');
  expect(() => readBuildOptions({ SITE_BUILD_DATE: '2026-02-29' })).toThrow('SITE_BUILD_DATE');
  expect(() => validateContent({ ...input, games: [] }, releaseOptions)).toThrow('approved bilingual game');
});

test('W7-U02 language preference and translation keys match in both locales', () => {
  expect(preferredLanguage('en', ['ja-JP'])).toBe('en');
  expect(preferredLanguage('invalid', ['not_a_locale', 'ja-JP'])).toBe('ja');
  expect(preferredLanguage(null, ['fr-FR', 'ja-JP'])).toBe('en');
  expect(preferredLanguage(null, [])).toBe('ja');
  expect(Object.keys(messages.ja)).toEqual(Object.keys(messages.en));
  for (const key of ['platform', 'status', 'postType', 'cta', 'descriptions'] as const) {
    expect(Object.keys(messages.ja[key])).toEqual(Object.keys(messages.en[key]));
  }
});
