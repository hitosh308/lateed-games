import { isFaviconPng, isLogoOriginal } from '../../src/lib/content/site-settings.ts';
import { isSlug } from '../../src/lib/routing.ts';
import { mediaSchema, mediaSubmissionSchema, trailerCatalogSchema } from '../../src/lib/content/schema.ts';
import {
  captionLimit, checkSize, imageExtensions, imageLimit, inspectImage, inspectMp4, inspectVtt, trailerLimit,
} from '../../src/lib/content/media-inspection.ts';
import { catalogPath, describeBytes, mediaGitHub, recoveryUrl, registryPath } from './media-github.js';

const labels = {
  id: '素材 ID', kind: '種別', image: '画像ファイル', game: '対象作品', video: 'MP4 ファイル',
  jaVtt: '日本語 VTT', enVtt: '英語 VTT', poster: 'サムネイル素材', burned: '焼き込み字幕言語',
  captionJa: '日本語キャプション', captionEn: '英語キャプション', altJa: '日本語 alt', altEn: '英語 alt',
  descriptionJa: '日本語の説明', descriptionEn: '英語の説明', license: '権利台帳番号',
  github: 'GitHub 公開承認番号', web: '公式サイト掲載承認番号',
  githubApproved: 'このファイル一式の公開 GitHub への登録が承認済みです',
  webApproved: 'このファイル一式の公式サイトへの掲載が承認済みです',
};

const escape = value => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function input(name, attrs = 'required maxlength="120"') {
  return `<label>${labels[name]}<input name="${name}" ${attrs}></label>`;
}
function select(name, options) {
  return `<label>${labels[name]}<select name="${name}" required>${options.map(([value, text]) =>
    `<option value="${escape(value)}">${escape(text)}</option>`).join('')}</select></label>`;
}
function textarea(name) {
  return `<label>${labels[name]}<textarea name="${name}" rows="3" maxlength="1500" required></textarea></label>`;
}

async function localFile(form, name, limit) {
  const file = form.elements[name].files[0];
  checkSize(file?.size ?? 0, limit, labels[name]);
  return file.arrayBuffer();
}

function checkDecode(element, url, isVideo, signal) {
  return new Promise((resolve, reject) => {
    function finish(error) {
      clearTimeout(timer);
      element.removeEventListener(event, success);
      element.removeEventListener('error', failure);
      signal.removeEventListener('abort', failure);
      if (error) reject(error);
      else resolve();
    }
    const event = isVideo ? 'loadeddata' : 'load';
    const success = () => finish();
    const failure = () => finish(new Error('ブラウザーでファイルを読み込めません。'));
    const timer = setTimeout(failure, 12_000);
    element.addEventListener(event, success, { once: true });
    element.addEventListener('error', failure, { once: true });
    signal.addEventListener('abort', failure, { once: true });
    element.src = url;
    if (isVideo) element.load();
  });
}

export function createMediaEditor() {
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'media-open';
  open.textContent = '素材・トレーラー登録';
  open.hidden = true;
  const dialog = document.createElement('dialog');
  dialog.className = 'media-dialog';
  dialog.setAttribute('aria-labelledby', 'media-title');
  dialog.innerHTML = `
    <header><h2 id="media-title">素材・トレーラー登録</h2><button type="button" data-close>閉じる</button></header>
    <p role="status" aria-live="polite"></p>
    <a data-result target="_blank" rel="noopener noreferrer" hidden></a>
    <label>登録内容<select data-mode><option value="image">新規画像</option><option value="trailer">トレーラー</option></select></label>
    <form>
      <fieldset data-fields></fieldset>
      <div data-preview></div>
      <fieldset data-approval disabled>
        <legend>公開登録の承認記録</legend>
        ${input('license', 'required maxlength="120" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*"')}
        ${input('github')}${input('web')}
        ${input('githubApproved', 'type="checkbox" required')}${input('webApproved', 'type="checkbox" required')}
      </fieldset>
      <div class="media-actions">
        <button type="button" data-check>ファイルを確認</button>
        <button type="submit" disabled>登録 PR を作成</button>
        <button type="button" data-cancel hidden>送信を中断</button>
      </div>
    </form>`;
  document.body.append(open, dialog);
  const find = selector => dialog.querySelector(selector);
  const form = find('form');
  const mode = find('[data-mode]');
  const fields = find('[data-fields]');
  const preview = find('[data-preview]');
  const approval = find('[data-approval]');
  const submit = find('[type=submit]');
  const check = find('[data-check]');
  const close = find('[data-close]');
  const cancel = find('[data-cancel]');
  const result = find('[data-result]');
  const status = find('[role=status]');
  let api;
  let state;
  let inspected;
  let work;
  let objectUrl;
  let finalizing = false;

  function message(value, reveal = false) {
    status.textContent = value;
    if (reveal) status.scrollIntoView({ block: 'nearest' });
  }
  function link(href, label) {
    result.hidden = !href;
    if (href) result.href = href;
    else result.removeAttribute('href');
    result.textContent = label ?? '';
  }
  function lock(busy) {
    fields.disabled = busy;
    approval.disabled = busy || !inspected;
    submit.disabled = approval.disabled;
    mode.disabled = check.disabled = busy;
    close.disabled = busy;
    cancel.hidden = !busy || finalizing;
  }
  function resetFiles() {
    inspected = undefined;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
    preview.replaceChildren();
    for (const name of ['githubApproved', 'webApproved']) form.elements[name].checked = false;
    lock(false);
  }
  function render() {
    resetFiles();
    const choices = [['', '選択してください']];
    if (mode.value === 'image') {
      fields.innerHTML = input('image', 'type="file" accept=".jpg,.jpeg,.png,.webp" required')
        + input('id', 'required maxlength="80"')
        + select('kind', [
          ['concept', 'コンセプト'], ['screenshot', 'スクリーンショット'],
          ['illustration', 'イラスト'], ['videoPoster', '動画サムネイル'], ['logo', 'サイトロゴ'], ['favicon', 'ファビコン'],
        ])
        + input('captionJa', 'required maxlength="300"') + input('captionEn', 'required maxlength="300"')
        + input('altJa', 'maxlength="300"') + input('altEn', 'maxlength="300"');
    } else {
      const games = [...state.files.keys()].flatMap(path => {
        const match = /^src\/content\/games\/ja\/([^/]+)\.md$/.exec(path);
        return match && isSlug(match[1]) && state.files.has(`src/content/games/en/${match[1]}.md`) ? [[match[1], match[1]]] : [];
      });
      const posters = state.registry.items.filter(item => item.kind === 'videoPoster'
        && item.githubApproved && item.webApproved);
      fields.innerHTML = select('game', [...choices, ...games])
        + input('video', 'type="file" accept=".mp4" required')
        + input('jaVtt', 'type="file" accept=".vtt" required') + input('enVtt', 'type="file" accept=".vtt" required')
        + select('poster', [...choices, ...posters.map(item => [item.id, `${item.id} · ${item.caption.ja}`])])
        + select('burned', [['none', 'なし'], ['ja', '日本語'], ['en', '英語']])
        + textarea('descriptionJa') + textarea('descriptionEn');
    }
  }

  mode.addEventListener('change', render);
  fields.addEventListener('change', event => {
    if (event.target.type === 'file') {
      resetFiles();
      message('ファイルを確認してください。');
    }
    if (event.target.name === 'game' && mode.value === 'trailer') {
      const previous = state.catalog[event.target.value];
      form.elements.poster.value = previous?.posterAsset ?? '';
      form.elements.burned.value = previous?.burnedInCaptionLanguage ?? 'none';
      form.elements.descriptionJa.value = previous?.description?.ja ?? '';
      form.elements.descriptionEn.value = previous?.description?.en ?? '';
    }
    for (const name of ['githubApproved', 'webApproved']) form.elements[name].checked = false;
  });

  check.addEventListener('click', async () => {
    resetFiles();
    const job = new AbortController();
    work = job;
    lock(true);
    message('選択ファイルを端末内で検査しています。');
    try {
      const video = mode.value === 'trailer';
      const bytes = await (video ? localFile(form, 'video', trailerLimit) : localFile(form, 'image', imageLimit));
      const info = video ? inspectMp4(bytes) : inspectImage(bytes);
      const record = await describeBytes(bytes);
      let captions;
      if (video) {
        const ja = await localFile(form, 'jaVtt', captionLimit);
        const en = await localFile(form, 'enVtt', captionLimit);
        inspectVtt(ja, info.duration);
        inspectVtt(en, info.duration);
        captions = { ja: { bytes: ja, ...await describeBytes(ja) }, en: { bytes: en, ...await describeBytes(en) } };
        if (captions.ja.sha256 === captions.en.sha256) throw new Error('日英の字幕が同じファイルです。');
      }
      job.signal.throwIfAborted();
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: video ? 'video/mp4' : 'image/' + info.format }));
      const media = document.createElement(video ? 'video' : 'img');
      if (video) {
        media.controls = media.playsInline = true;
        media.preload = 'auto';
      } else {
        media.alt = '選択画像のプレビュー';
      }
      preview.append(media);
      await checkDecode(media, objectUrl, video, job.signal);
      job.signal.throwIfAborted();
      if (!video && (media.naturalWidth !== info.width || media.naturalHeight !== info.height)) {
        throw new Error('画像の寸法を確認できません。');
      }
      const metadata = document.createElement('p');
      const type = video ? `MP4 · ${info.durationSeconds} 秒` : `${info.format} · ${info.width} × ${info.height}`;
      metadata.textContent = `${type} · ${record.size.toLocaleString()} バイト · SHA-256 ${record.sha256}`;
      preview.append(metadata);
      inspected = { bytes, info, record, captions };
      message('検査が完了しました。承認記録を入力してください。');
    } catch (error) {
      resetFiles();
      message(job.signal.aborted ? '検査を中断しました。' : error.message, true);
    } finally {
      if (work === job) {
        work = undefined;
        lock(false);
      }
    }
  });

  function prepare(data) {
    const text = name => String(data.get(name) ?? '').trim();
    const submission = mediaSubmissionSchema.parse({
      approvedBy: state.user, recordedAt: new Date().toISOString(), githubApprovalRef: text('github'),
      webApprovalRef: text('web'), githubApproved: data.has('githubApproved'), webApproved: data.has('webApproved'),
    });
    const { record, info, bytes, captions } = inspected;
    const licenseRecordId = text('license');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(licenseRecordId)) throw new Error('権利台帳番号を確認してください。');
    if (mode.value === 'image') {
      const id = text('id');
      const kind = text('kind');
      if (!isSlug(id)) throw new Error('素材 ID は英小文字・数字・ハイフンで指定してください。');
      if (state.registry.items.some(item => item.id === id)) throw new Error('素材 ID は登録済みです。');
      if (kind === 'logo' && !isLogoOriginal(info.width, info.height)) {
        throw new Error('サイトロゴには 1700 × 1050 の原本を選択してください。');
      }
      if (kind === 'favicon' && !isFaviconPng(info.format, info.width, info.height)) {
        throw new Error('ファビコンには正方形の PNG を選択してください（32～512px を推奨）。');
      }
      const path = `/media/cms/${id}.${imageExtensions[info.format]}`;
      const { approvedBy, recordedAt, ...approvalRefs } = submission;
      const entry = {
        id, path, kind, width: info.width, height: info.height, licenseRecordId, ...approvalRefs,
        caption: { ja: text('captionJa'), en: text('captionEn') },
        alt: { ja: text('altJa'), en: text('altEn') },
        inspection: { format: info.format, ...record, approvedBy, recordedAt },
      };
      const registry = mediaSchema.parse({ ...state.registry, items: [...state.registry.items, entry] });
      return { title: 'CMS: 素材登録 ' + id, path: registryPath, data: registry,
        uploads: [{ path: 'public' + path, bytes, unique: true }], remove: [] };
    }
    const slug = text('game');
    if (!isSlug(slug) || !['ja', 'en'].every(lang => state.files.has(`src/content/games/${lang}/${slug}.md`))) {
      throw new Error('対象作品を確認してください。');
    }
    const posterAsset = text('poster');
    if (!state.registry.items.some(item => item.id === posterAsset && item.kind === 'videoPoster'
      && item.githubApproved && item.webApproved)) throw new Error('承認済みのサムネイルを選択してください。');
    const prefix = `/trailers/${slug}/${record.sha256}`;
    const src = prefix + '.mp4';
    const paths = { ja: prefix + '-ja.vtt', en: prefix + '-en.vtt' };
    const { ja, en } = captions;
    const burned = text('burned');
    const next = {
      src, captions: paths, posterAsset, durationSeconds: info.durationSeconds, webApprovalRef: submission.webApprovalRef,
      description: { ja: text('descriptionJa'), en: text('descriptionEn') },
      ...(burned === 'none' ? {} : { burnedInCaptionLanguage: burned }),
      submission: { ...submission, licenseRecordId, files: {
        video: record, ja: { size: ja.size, sha256: ja.sha256 }, en: { size: en.size, sha256: en.sha256 },
      } },
    };
    const previous = Object.hasOwn(state.catalog, slug) ? state.catalog[slug] : undefined;
    return { title: 'CMS: トレーラー登録 ' + slug, path: catalogPath,
      data: trailerCatalogSchema.parse({ ...state.catalog, [slug]: next }),
      uploads: [
        { path: 'public' + src, bytes, unique: true },
        { path: 'public' + paths.ja, bytes: ja.bytes },
        { path: 'public' + paths.en, bytes: en.bytes },
      ],
      remove: previous ? [previous.src, previous.captions.ja, previous.captions.en].map(path => 'public' + path) : [],
    };
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (work || !inspected || !api) return;
    const job = new AbortController();
    link();
    try {
      const plan = prepare(new FormData(form));
      work = job;
      lock(true);
      message('承認済み素材を GitHub に送信しています。');
      plan.onFinalize = () => {
        finalizing = true;
        lock(true);
        message('素材をまとめたコミットから PR を作成しています。');
      };
      const url = await api.publish(state, plan, job.signal);
      link(url, '登録 PR を開く');
      message('登録 PR を作成しました。', true);
      resetFiles();
      lock(true);
    } catch (error) {
      if (!job.signal.aborted) link(recoveryUrl, '登録状況を GitHub で確認');
      message(job.signal.aborted ? '送信を中断しました。' : error.message, true);
      lock(false);
    } finally {
      finalizing = false;
      close.disabled = false;
      cancel.hidden = true;
      work = undefined;
    }
  });

  open.addEventListener('click', async () => {
    if (!api || dialog.open) return;
    form.reset();
    resetFiles();
    link();
    const loading = new AbortController();
    work = loading;
    fields.replaceChildren();
    dialog.showModal();
    form.hidden = mode.parentElement.hidden = true;
    message('main の登録情報を読み込んでいます。');
    try {
      state = await api.snapshot(loading.signal);
      loading.signal.throwIfAborted();
      state.registry = mediaSchema.parse(state.registry);
      state.catalog = trailerCatalogSchema.parse(state.catalog);
      render();
      form.hidden = mode.parentElement.hidden = false;
      message('ファイルを選択してください。検査とプレビューは端末内で行います。');
    } catch (error) {
      if (!loading.signal.aborted) message(error.message);
    } finally {
      if (work === loading) work = undefined;
    }
  });
  cancel.addEventListener('click', () => work?.abort());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (work) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    if (!finalizing) work?.abort();
    resetFiles();
    form.reset();
    fields.replaceChildren();
  });

  return user => {
    api = user?.token ? mediaGitHub(user.token) : undefined;
    open.hidden = !api;
    if (!api && !finalizing) dialog.close();
  };
}
