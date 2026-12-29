import { parse as parseYaml, stringify } from 'yaml';
import { isSlug } from '../../src/lib/routing.ts';
import {
  faqSchema, gameSchema, gameShared, legalSchema, mediaSchema, postSchema, postShared, settingsSchema,
} from '../../src/lib/content/schema.ts';

const markdownSchemas = { games: gameSchema, posts: postSchema, legal: legalSchema };
const sharedFields = { games: Object.keys(gameShared.shape), posts: Object.keys(postShared.shape) };
const registryPath = 'src/content/media/registry.json';
const faqPath = 'src/content/support/faq.json';
const mainUrl = 'https://raw.githubusercontent.com/hitosh308/lateed-games/refs/heads/main/';

const markdownFormat = {
  fromFile(raw) {
    if (!raw) return {};
    const match = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(raw);
    if (match?.index !== 0) throw new Error('Markdown の YAML フロントマターが見つかりません。');
    return { ...parseYaml(match[1]), body: raw.slice(match[0].length) };
  },
  toFile({ body = '', entrySlug, __lateedOmitLocale, ...data }) {
    const yaml = stringify(data, { defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' });
    return '---\n' + yaml + '---\n' + body;
  },
};

async function readMain(path, schema) {
  const response = await fetch(mainUrl + path, { credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error('main のデータを確認できません。再読込してから保存してください。');
  return schema.parse(await response.json());
}

function parse(schema, data, label) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
    throw new Error(`${label} — ${details.join(' / ')}`);
  }
  return result.data;
}

function optionalFields(data, fields) {
  const normalized = { ...data };
  for (const field of fields) {
    if (normalized[field] === '' || normalized[field] == null) delete normalized[field];
  }
  return normalized;
}

function emptyObject(value) {
  return value == null || value === '' || (
    typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(emptyObject)
  );
}

function requireApproval({ publication, webApprovalRef }) {
  if (publication === 'ready' && !webApprovalRef) throw new Error('ready には Web 承認番号が必要です。');
}

function checkAssets(assets, ids) {
  for (const id of ids) {
    if (id !== undefined && !assets.has(id)) throw new Error(`承認済み素材が見つかりません (${id})。`);
  }
}

function markdownData(collection, record, locale, assets) {
  const { body, entrySlug, __lateedOmitLocale, ...data } = record;
  const normalized = optionalFields(data, [
    'webApprovalRef', 'releaseDate', 'heroAsset', 'storyHeading', 'gameSlug', 'publishDate', 'updatedDate', 'featuredImage',
  ]);
  if (normalized.seo) normalized.seo = optionalFields(normalized.seo, ['ogImage']);
  if (collection === 'games') {
    for (const url of ['steamUrl', 'demoUrl']) if (normalized[url] === '') delete normalized[url];
    normalized.gallery ??= [];
    normalized.features = (normalized.features ?? []).map((item) => optionalFields(item, ['assetId']));
  }
  const validated = parse(markdownSchemas[collection], normalized, locale);
  requireApproval(validated);
  if (collection === 'posts' && validated.publication === 'ready' && !validated.publishDate) {
    throw new Error('ready のニュースには公開日が必要です。');
  }
  checkAssets(assets, [validated.seo.ogImage, validated.heroAsset, validated.featuredImage,
    ...(validated.gallery ?? []), ...(validated.features ?? []).map(({ assetId }) => assetId)]);
  if (typeof body !== 'string' || !body.trim() || Array.from(body).length > 32_000) {
    throw new Error(`${locale} — 本文は必須です（32,000文字まで）。`);
  }
  const result = { ...validated, body };
  // Keep the site's default when the optional field was absent from the entry.
  if (collection === 'games' && normalized.demoApproved === undefined) delete result.demoApproved;
  if (new TextEncoder().encode(markdownFormat.toFile(result)).byteLength > 128 * 1024) {
    throw new Error(`${locale} — Markdown は128 KiBまでです。`);
  }
  return result;
}

async function saveMarkdown(entry, collection, data) {
  const path = entry.get('path');
  const newRecord = entry.get('newRecord');
  const slug = collection === 'legal' && newRecord ? 'privacy' : newRecord ? data.entrySlug : entry.get('slug');
  if (typeof slug !== 'string' || !isSlug(slug) || (collection === 'legal' && slug !== 'privacy')) {
    throw new Error('URL スラッグは英小文字・数字・ハイフンで指定してください。');
  }
  if (!newRecord && path !== `src/content/${collection}/${slug}.md`) {
    throw new Error('既存の保存先を確認できません。Git で変更内容を確認してください。');
  }

  const { items } = await readMain(registryPath, mediaSchema);
  const approved = new Set(items.filter(({ githubApproved, webApproved }) => githubApproved && webApproved).map(({ id }) => id));
  const enPath = ['i18n', 'en', 'data'];
  const enData = entry.getIn(enPath)?.toJS() ?? {};
  const isPost = collection === 'posts';
  const savedLocales = entry.get('i18nLocales');
  const isTranslationPresent = (locale, record) => !!savedLocales?.includes(locale)
    || record.localeReady === true
    || ['title', 'excerpt', 'seo', 'body'].some(field => !emptyObject(record[field]));
  const hasJapanese = !isPost || isTranslationPresent('ja', data);
  const hasEnglish = !isPost || isTranslationPresent('en', enData);
  if (!hasJapanese && !hasEnglish) throw new Error('ニュースは少なくとも一方の言語を入力してください。');

  const validateLocale = (locale, record) => {
    if (isPost && !savedLocales?.includes(locale) && record.localeReady === undefined) {
      // Decap does not apply widget defaults to a newly filled locale on an existing entry.
      record = { ...record, localeReady: false };
    }
    return markdownData(collection, record, locale, approved);
  };
  const ja = hasJapanese ? validateLocale('ja', data) : null;
  for (const field of sharedFields[collection] ?? []) enData[field] = (ja ?? data)[field];
  const en = hasEnglish ? validateLocale('en', enData) : null;
  const post = ja ?? en;
  if (isPost && post.important && post.publication === 'ready' && (!ja?.localeReady || !en?.localeReady)) {
    throw new Error('公開候補の重要告知には日英両方の掲載承認が必要です。');
  }

  const empty = entry.get('data').clear();
  const primary = ja ?? { __lateedOmitLocale: true, title: en.title };
  if (newRecord && collection !== 'legal') primary.entrySlug = slug;
  const updated = entry.set('data', empty.merge(primary));
  return en ? updated.setIn(enPath, empty.merge(en)) : updated.deleteIn(enPath);
}

async function saveJson(collection, data) {
  switch (collection) {
    case 'settings': {
      const normalized = optionalFields(data, ['featuredGameSlug']);
      if (emptyObject(normalized.footerText)) delete normalized.footerText;
      normalized.contact = optionalFields(data.contact, ['email', 'webApprovalRef']);
      const settings = parse(settingsSchema, normalized, 'サイト設定');
      if (settings.socialLinks.length) throw new Error('承認済みの SNS リンクはありません。');
      return settings;
    }
    case 'faq': {
      const items = (data.items ?? []).map((item) => {
        const normalized = optionalFields(item, ['gameSlug', 'updatedDate']);
        if (emptyObject(normalized.link)) delete normalized.link;
        return normalized;
      });
      const faq = parse(faqSchema, { ...data, items }, 'FAQ');
      const ids = new Set(faq.items.map(({ id }) => id));
      if (ids.size !== faq.items.length) throw new Error('FAQ ID が重複しています。');
      faq.items.forEach(requireApproval);
      const previous = await readMain(faqPath, faqSchema);
      if (previous.items.some(({ id }) => !ids.has(id))) throw new Error('保存済みの FAQ ID は変更・削除できません。');
      return faq;
    }
    case 'media': {
      const registry = parse(mediaSchema, data, '承認済み素材');
      const approved = await readMain(registryPath, mediaSchema);
      const metadata = ({ caption, alt, ...item }) => JSON.stringify(item);
      if (registry.items.length !== approved.items.length || registry.items.some((item, index) =>
        !item.githubApproved || !item.webApproved || metadata(item) !== metadata(approved.items[index]),
      )) {
        throw new Error('説明文と代替テキストのみ更新できます。素材登録は承認後に Git PR で行ってください。');
      }
      return registry;
    }
    default:
      throw new Error('保存先のコレクションを確認できません。');
  }
}

function registerEditor(CMS, h) {
  // Suppress Decap's built-in media UI. References use the approved registry relation.
  CMS.registerMediaLibrary({ name: 'approved-registry', init: () => ({}) });
  CMS.registerCustomFormat('site-markdown', 'md', markdownFormat);
  CMS.registerWidget('read-only', ({ forID, value, classNameWrapper }) =>
    h('input', { id: forID, value: value ?? '', readOnly: true, className: classNameWrapper }));
  CMS.registerWidget('entry-slug', ({ forID, value, entry, onChange, classNameWrapper }) =>
    h('input', {
      id: forID,
      value: entry.get('newRecord') ? value ?? '' : entry.get('slug'),
      readOnly: !entry.get('newRecord'),
      onChange: (event) => onChange(event.target.value),
      className: classNameWrapper,
    }));
  CMS.registerEventListener({
    name: 'preSave',
    handler: async ({ entry }) => {
      // Decap also puts read-only GitHub tree results in mediaFiles for file collections.
      // Only draft records produce upload assets. Reject file/URL payloads defensively as well.
      const mediaFiles = entry.get('mediaFiles');
      if (mediaFiles?.some(file => file.get('draft') || file.has('file') || file.has('url'))) {
        throw new Error('素材のアップロードは Git PR で行ってください。');
      }
      const collection = entry.get('collection');
      const data = entry.get('data').toJS();
      return Object.hasOwn(markdownSchemas, collection)
        ? saveMarkdown(entry, collection, data)
        : entry.get('data').clear().merge(await saveJson(collection, data));
    },
  });
  for (const name of ['prePublish', 'preUnpublish']) {
    CMS.registerEventListener({
      name,
      handler: () => { throw new Error('公開内容の変更は GitHub の PR と CI を確認して行ってください。'); },
    });
  }
}

window.CMS_MANUAL_INIT = true;
const script = document.createElement('script');
script.src = './vendor/decap-cms.js';
script.onload = () => {
  registerEditor(window.CMS, window.h);
  window.CMS.init();
};
script.onerror = () => {
  document.body.textContent = 'CMS を読み込めませんでした。再読込してください。';
};
document.head.append(script);
