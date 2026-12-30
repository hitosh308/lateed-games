import { parse as parseYaml, stringify } from 'yaml';
import { registerNewsBody, validateNewsBody } from './news-editor.js';
import { createMediaEditor } from './media-editor.js';
import { canUseSiteAsset, invalidSiteAsset, siteAssetLabels } from '../../src/lib/content/site-settings.ts';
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

async function readApprovedImages() {
  const { items } = await readMain(registryPath, mediaSchema);
  return items.filter(({ githubApproved, webApproved }) => githubApproved && webApproved);
}

const localeLabel = { ja: '日本語', en: '英語' };
const fieldLabels = {
  title: 'タイトル', body: '本文', sortOrder: '表示順', order: '表示順', genre: 'ジャンル',
  summary: '概要', excerpt: '概要', storyHeading: 'ストーリー見出し', features: '特徴',
  'features.title': '見出し', 'features.description': '説明', assetId: '素材',
  seo: 'SEO タイトル・SEO 説明', 'seo.title': 'SEO タイトル', 'seo.description': 'SEO 説明', ogImage: 'OGP 画像',
  publication: '公開候補', webApprovalRef: 'Web 承認番号', status: '開発・発売状態',
  steamUrl: 'Steam URL', demoUrl: '体験版 URL', demoApproved: '体験版の掲載承認',
  platformLabelCode: 'プラットフォーム', theme: 'テーマ', heroAsset: 'メイン画像', gallery: 'ギャラリー',
  releaseDate: '発売日', publishDate: '公開日', updatedDate: '更新日', revisedDate: '改定日',
  type: '種別', important: '重要告知', featuredImage: '記事画像', localeReady: 'この言語の公開承認',
  gameSlug: '関連作品スラッグ', featuredGameSlug: '注目作品スラッグ', brandIntro: 'ブランド紹介',
  footerText: 'フッター', contact: '問い合わせ先', state: '掲載状態', email: 'メールアドレス',
  question: '質問', answer: '回答', link: 'サイト内リンク', label: '表示名', path: 'パス',
  caption: 'キャプション', alt: '代替テキスト', id: 'ID',
  externalLinks: '承認済み外部リンク', url: '外部 URL',
  socialLinks: 'SNS リンク', 'socialLinks.kind': 'SNS 種別', 'socialLinks.url': 'SNS プロフィール URL',
  homeSeo: 'トップページ SEO', 'homeSeo.title': 'SEO タイトル', 'homeSeo.description': 'SEO 説明',
  ...siteAssetLabels,
  ja: '日本語', en: '英語',
};

function fieldLabel(path) {
  return path.map((key, index) => {
    if (typeof key === 'number') return `${key + 1}件目`;
    if (key === 'seo' && path.length > 1) return 'SEO';
    if (key === 'items') return '一覧';
    const parents = path.slice(0, index).filter(part => typeof part === 'string');
    return fieldLabels[[...parents, key].join('.')] ?? fieldLabels[key] ?? key;
  }).join(' / ');
}

function issueMessage(issue, source) {
  const value = issue.path.reduce((data, key) => data?.[key], source);
  if (value == null || (typeof value === 'string' && !value.trim() && issue.message.startsWith('Expected plain text'))) {
    return '必須項目です。入力してください。';
  }
  if (issue.code === 'unrecognized_keys') {
    return `${issue.keys.map(key => fieldLabel([key])).join('・')}はこの設定では入力できません。空欄にしてください。`;
  }
  const limit = /^Expected plain text of at most (\d+) characters$/.exec(issue.message)?.[1];
  if (limit) return `制御文字や < > を含まないテキストを${limit}文字以内で入力してください。`;
  if (issue.message === 'Expected a valid YYYY-MM-DD date') return '実在する日付を YYYY-MM-DD 形式で入力してください。';
  if (issue.message.startsWith('Invalid slug')) return '英小文字・数字・ハイフンで最大80文字です。';
  if (issue.message === 'Expected site links') return '日英ともサイト内パスを指定してください。';
  if (issue.message === 'Expected a safe HTTPS news URL') return '公開サイトの安全な HTTPS URL を入力してください。';
  if (issue.message === 'Expected an HTTPS profile URL for the selected social service') {
    return '選択した SNS のプロフィールに対応する安全な HTTPS URL を入力してください。';
  }
  if (issue.message === 'Duplicate social profile') return '同じ SNS プロフィールは1回まで登録できます。掲載停止中のリンクも対象です。';
  if (issue.message === 'Duplicate external URL') return '同じ URL は1回まで登録できます。';
  if (issue.path.at(-1) === 'externalLinks' && issue.code === 'too_big') return '最大30件まで登録できます。';
  if (issue.message === 'Duplicate gallery ID') return '同じ素材は1回まで選択できます。';
  if (issue.message === 'Decorative alt must be empty in both languages') return '日英両方を入力するか、装飾画像なら両方とも空欄にしてください。';
  if (issue.path.at(-1) === 'email') return 'メールアドレスを正しい形式で入力してください。';
  if (issue.path.at(-1) === 'webApprovalRef') return '英数字で始まる英数字・ピリオド・下線・ハイフンで最大120文字です。';
  if (issue.path.at(-1) === 'features' && issue.code === 'too_big') return '最大8件まで登録できます。';
  if (issue.path.at(-1) === 'sortOrder' || issue.path.at(-1) === 'order') return '0以上の整数を入力してください。';
  return '値が入力形式に合っていません。項目の説明を確認してください。';
}

function parse(schema, data, label) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map(issue => {
      const field = fieldLabel(issue.path);
      return [field, issueMessage(issue, data)].filter(Boolean).join('：');
    });
    throw new Error(`${label} — ${details.join(' ／ ')}`);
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

function requireApproval({ publication, webApprovalRef }, label) {
  if (publication === 'ready' && !webApprovalRef) throw new Error(`${label} — ready には Web 承認番号が必要です。`);
}

function checkAssets(assets, references, label) {
  for (const [field, id] of references) {
    if (id !== undefined && !assets.has(id)) throw new Error(`${label} — ${field}：承認済み素材が見つかりません (${id})。`);
  }
}

function markdownData(collection, record, locale, assets) {
  const { body, entrySlug, __lateedOmitLocale, ...data } = record;
  const normalized = optionalFields(data, [
    'webApprovalRef', 'releaseDate', 'heroAsset', 'storyHeading', 'gameSlug', 'publishDate', 'updatedDate', 'featuredImage', 'externalLinks',
  ]);
  if (normalized.seo) normalized.seo = optionalFields(normalized.seo, ['ogImage']);
  if (collection === 'games') {
    for (const url of ['steamUrl', 'demoUrl']) if (normalized[url] === '') delete normalized[url];
    normalized.gallery ??= [];
    normalized.features = (normalized.features ?? []).map((item) => optionalFields(item, ['assetId']));
  }
  const label = localeLabel[locale];
  const validated = parse(markdownSchemas[collection], normalized, label);
  requireApproval(validated, label);
  if (collection === 'posts' && validated.publication === 'ready' && !validated.publishDate) {
    throw new Error(`${label} — ready のニュースには公開日が必要です。`);
  }
  checkAssets(assets, [
    ['OGP 画像', validated.seo.ogImage], ['メイン画像', validated.heroAsset], ['記事画像', validated.featuredImage],
    ...(validated.gallery ?? []).map((id, index) => [`ギャラリー ${index + 1}件目`, id]),
    ...(validated.features ?? []).map(({ assetId }, index) => [`特徴 ${index + 1}件目の素材`, assetId]),
  ], label);
  if (typeof body !== 'string' || !body.trim() || Array.from(body).length > 32_000) {
    throw new Error(`${label} — 本文は必須です（32,000文字まで）。`);
  }
  if (collection === 'posts') {
    try {
      validateNewsBody(body, validated.externalLinks, assets);
    } catch (error) {
      throw new Error(`${label} — ${error.message}`, { cause: error });
    }
  }
  const result = { ...validated, body };
  // Keep the site's default when the optional field was absent from the entry.
  if (collection === 'games' && normalized.demoApproved === undefined) delete result.demoApproved;
  if (new TextEncoder().encode(markdownFormat.toFile(result)).byteLength > 128 * 1024) {
    throw new Error(`${label} — Markdown は128 KiBまでです。`);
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

  const approved = new Set((await readApprovedImages()).map(({ id }) => id));
  const enPath = ['i18n', 'en', 'data'];
  const enData = entry.getIn(enPath)?.toJS() ?? {};
  const isPost = collection === 'posts';
  const savedLocales = entry.get('i18nLocales');
  const isTranslationPresent = (locale, record) => !!savedLocales?.includes(locale)
    || record.localeReady === true
    || record.externalLinks?.length > 0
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
      const normalized = optionalFields(data, ['featuredGameSlug', ...Object.keys(siteAssetLabels)]);
      for (const field of ['footerText', 'homeSeo']) {
        if (emptyObject(normalized[field])) delete normalized[field];
      }
      normalized.socialLinks = (data.socialLinks ?? []).map(link => ({ enabled: false, ...link }));
      normalized.contact = optionalFields(data.contact, ['email', 'webApprovalRef']);
      const settings = parse(settingsSchema, normalized, 'サイト設定');
      if (Object.keys(siteAssetLabels).some(field => settings[field] !== undefined)) {
        const approved = new Map((await readApprovedImages()).map(item => [item.id, item]));
        const invalid = invalidSiteAsset(settings, approved);
        if (invalid) throw new Error(`サイト設定 — ${siteAssetLabels[invalid.field]}：用途に合う承認済み素材が見つかりません (${invalid.id})。`);
      }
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
      faq.items.forEach((item, index) => requireApproval(item, `FAQ ${index + 1}件目（${item.id}）`));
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
        throw new Error('説明文と代替テキストのみ更新できます。新しい素材は素材・トレーラー登録から追加してください。');
      }
      return registry;
    }
    default:
      throw new Error('保存先のコレクションを確認できません。');
  }
}

function registerSiteAsset(CMS, h) {
  // Share one request for the four controls. Save always rereads main.
  let loading;
  CMS.registerWidget('site-asset', window.createClass({
    getInitialState() {
      return { images: undefined, error: false };
    },
    componentDidMount() {
      this.active = true;
      loading ??= readApprovedImages().finally(() => { loading = undefined; });
      loading.then(
        images => { if (this.active) this.setState({ images }); },
        () => { if (this.active) this.setState({ error: true }); },
      );
    },
    componentWillUnmount() {
      this.active = false;
    },
    render() {
      const { field, forID, value, onChange, classNameWrapper } = this.props;
      const { images, error } = this.state;
      const eligible = (images ?? []).filter(asset => canUseSiteAsset(field.get('name'), asset));
      return h('select', {
        id: forID, className: classNameWrapper, value: value ?? '', disabled: !images,
        onChange: event => onChange(event.target.value),
      }, [
        h('option', { key: '', value: '' }, error ? '素材を取得できません。再読込してください。'
          : images ? '未設定' : '承認済み素材を読み込み中…'),
        ...(value && !eligible.some(asset => asset.id === value)
          ? [h('option', { key: value, value }, images ? `${value}（選択不可）` : value)] : []),
        ...eligible.map(({ id, caption }) => h('option', { key: id, value: id }, `${id} · ${caption.ja}`)),
      ]);
    },
  }));
}

function registerEditor(CMS, h) {
  // Suppress Decap's built-in media UI. References use the approved registry relation.
  CMS.registerMediaLibrary({ name: 'approved-registry', init: () => ({}) });
  CMS.registerCustomFormat('site-markdown', 'md', markdownFormat);
  registerSiteAsset(CMS, h);
  registerNewsBody(CMS, h, window.createClass, readApprovedImages);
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

export const setMediaSession = createMediaEditor();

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
