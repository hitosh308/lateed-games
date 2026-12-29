const owner = 'hitosh308';
const repository = `${owner}/lateed-games`;
const api = `https://api.github.com/repos/${repository}`;
const branch = 'media-registration/pending';
export const recoveryUrl = `https://github.com/${repository}/compare/main...${branch}`;
const utf8 = new TextEncoder();

export const registryPath = 'src/content/media/registry.json';
export const catalogPath = 'src/content/media/trailers.json';

const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
export async function describeBytes(bytes) {
  return { size: bytes.byteLength, sha256: hex(await crypto.subtle.digest('SHA-256', bytes)) };
}

async function gitBlobId(bytes) {
  const prefix = utf8.encode(`blob ${bytes.byteLength}\0`);
  const data = new Uint8Array(prefix.length + bytes.byteLength);
  data.set(prefix);
  data.set(new Uint8Array(bytes), prefix.length);
  return hex(await crypto.subtle.digest('SHA-1', data));
}

function base64(bytes) {
  const data = new Uint8Array(bytes);
  if (data.toBase64) return data.toBase64();
  const parts = [];
  for (let start = 0; start < data.length; start += 24_576) {
    parts.push(btoa(String.fromCharCode(...data.subarray(start, start + 24_576))));
  }
  return parts.join('');
}

export function mediaGitHub(token) {
  async function request(path, signal, body, allowMissing = false) {
    const response = await fetch((path === '/user' ? 'https://api.github.com' : api) + path, {
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'token ' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`GitHub の操作に失敗しました（${path.split('?')[0]}、HTTP ${response.status}）。登録状況を確認してください。`);
    }
    return response.json();
  }

  async function readJson(files, path, signal) {
    const file = files.get(path);
    if (!file || file.mode !== '100644') throw new Error(`main のデータを確認できません（${path}）。`);
    const { encoding, content } = await request('/git/blobs/' + file.sha, signal);
    if (encoding !== 'base64') throw new Error('GitHub のファイル形式を確認できません。');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(content), char => char.charCodeAt(0))));
  }

  async function snapshot(signal) {
    const [main, user] = await Promise.all([request('/branches/main', signal), request('/user', signal)]);
    const base = main.commit.sha;
    const tree = main.commit.commit.tree.sha;
    const data = await request(`/git/trees/${tree}?recursive=1`, signal);
    if (data.truncated) throw new Error('main のファイル一覧が長すぎます。GitHub で確認してください。');
    const files = new Map(data.tree.map(file => [file.path, file]));
    const [registry, catalog] = await Promise.all([
      readJson(files, registryPath, signal), readJson(files, catalogPath, signal),
    ]);
    return { base, tree, files, registry, catalog, user: user.login };
  }

  async function publish(state, plan, signal) {
    const existingBlobs = new Set([...state.files.values()]
      .filter(({ path }) => /^(public\/media\/|public\/trailers\/.*\.mp4$)/.test(path)).map(file => file.sha));
    // Verify path ownership and identify byte duplicates before sending blobs.
    for (const { path, bytes, unique } of plan.uploads) {
      if (state.files.has(path)) throw new Error('登録先が既に存在します。');
      if (unique && existingBlobs.has(await gitBlobId(bytes))) throw new Error('同じバイトの素材は登録済みです。');
    }
    for (const path of plan.remove) {
      if (state.files.get(path)?.mode !== '100644') throw new Error('更新前のトレーラーファイルを確認できません。');
    }
    const [main, pending] = await Promise.all([
      request('/branches/main', signal),
      request('/git/ref/heads/' + branch, signal, undefined, true),
    ]);
    if (main.commit.sha !== state.base) throw new Error('編集中に main が更新されました。閉じて再度開いてください。');
    if (pending) throw new Error('先行する素材登録があります。登録状況を確認してください。');

    const changes = [];
    for (const { path, bytes } of plan.uploads) {
      signal.throwIfAborted();
      const { sha } = await request('/git/blobs', signal, { content: base64(bytes), encoding: 'base64' });
      changes.push({ path, sha, mode: '100644', type: 'blob' });
    }
    for (const path of plan.remove) changes.push({ path, mode: '100644', type: 'blob', sha: null });
    changes.push({ path: plan.path, mode: '100644', type: 'blob', content: JSON.stringify(plan.data, null, 2) + '\n' });
    const { sha: tree } = await request('/git/trees', signal, { base_tree: state.tree, tree: changes });
    const { sha } = await request('/git/commits', signal, { message: plan.title, tree, parents: [state.base] });
    if ((await request('/branches/main', signal)).commit.sha !== state.base) {
      throw new Error('送信中に main が更新されました。閉じて再度開いてください。');
    }

    // Cancellation ends before this point. A ref, if visible, always has the complete commit.
    // Create-only ref semantics reject concurrent submissions across editors.
    signal.throwIfAborted();
    plan.onFinalize();
    await request('/git/refs', AbortSignal.timeout(30_000), { ref: 'refs/heads/' + branch, sha });
    const pull = await request('/pulls', AbortSignal.timeout(30_000), {
      title: plan.title, head: `${owner}:${branch}`, base: 'main',
      body: 'CMS からの素材登録です。差分の承認記録・ファイル・CI を確認してください。',
    });
    if (!Number.isSafeInteger(pull.number) || pull.number < 1) throw new Error('PR 番号を確認できません。');
    return `https://github.com/${repository}/pull/${pull.number}`;
  }

  return { snapshot, publish };
}
