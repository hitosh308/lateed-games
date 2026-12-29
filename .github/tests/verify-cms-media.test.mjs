import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const gate = fileURLToPath(new URL('../verify-cms-media.mjs', import.meta.url));
const registryPath = 'src/content/media/registry.json';
const catalogPath = 'src/content/media/trailers.json';
const registration = 'media-registration/pending';
const text = 'cms/media/registry';
const pair = value => ({ ja: value, en: value });
const approval = {
  githubApproved: true, webApproved: true, githubApprovalRef: 'FIXTURE-GH', webApprovalRef: 'FIXTURE-WEB',
};
const operator = { approvedBy: 'fixture', recordedAt: '2026-01-01T00:00:00.000Z' };
const describe = bytes => ({ size: Buffer.byteLength(bytes), sha256: createHash('sha256').update(bytes).digest('hex') });

function image(id, bytes) {
  return {
    id, path: `/media/cms/${id}.png`, caption: pair('Caption'), alt: pair('Alt'),
    kind: 'concept', width: 320, height: 180, licenseRecordId: 'FIXTURE', ...approval,
    inspection: { ...describe(bytes), format: 'png', ...operator },
  };
}

function trailer(slug, version) {
  const bytes = {
    video: `MP4 bytes for ${slug} ${version}`, ja: `日本語 ${version}`, en: `English ${version}`,
  };
  const records = Object.fromEntries(Object.entries(bytes).map(([key, value]) => [key, describe(value)]));
  const stem = `/trailers/${slug}/${records.video.sha256}`;
  const entry = {
    src: stem + '.mp4', posterAsset: 'fixture-poster', durationSeconds: 3,
    webApprovalRef: approval.webApprovalRef, captions: { ja: stem + '-ja.vtt', en: stem + '-en.vtt' },
    description: pair('Trailer description'),
    submission: { ...approval, ...operator, licenseRecordId: 'FIXTURE', files: records },
  };
  return {
    entry, files: { ['public' + entry.src]: bytes.video, ['public' + entry.captions.ja]: bytes.ja, ['public' + entry.captions.en]: bytes.en },
  };
}

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'web017-media-diff-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd }).toString().trim();
  function write(path, value, mode) {
    const output = join(cwd, path);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, typeof value === 'string' ? value : JSON.stringify(value), { mode });
  }
  function commit(message) {
    git('add', '-A');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  git('init', '-q');
  const current = image('current-image', 'Existing image');
  const registry = { schemaVersion: 1, items: [current] };
  const target = trailer('target-game', 'old');
  const other = trailer('other-game', 'old');
  const catalog = { 'target-game': target.entry, 'other-game': other.entry };
  write(registryPath, registry);
  write('public' + current.path, 'Existing image');
  write(catalogPath, catalog);
  write('src/content/media/web-009a-imp02-approval.json', { files: [] });
  for (const [path, content] of Object.entries({ ...target.files, ...other.files })) write(path, content);
  const base = commit('base');

  function registerImage() {
    const bytes = 'New image';
    const item = image('new-image', bytes);
    registry.items.push(item);
    write(registryPath, registry);
    write('public' + item.path, bytes);
    return item;
  }
  function registerTrailer(slug = 'target-game') {
    if (slug === 'target-game') for (const path of Object.keys(target.files)) rmSync(join(cwd, path));
    const next = trailer(slug, 'new');
    catalog[slug] = next.entry;
    write(catalogPath, catalog);
    for (const [path, content] of Object.entries(next.files)) write(path, content);
    return next.entry;
  }
  function verify(branch, error) {
    commit('proposed CMS change');
    const result = spawnSync(process.execPath, [gate, base, branch], { cwd, encoding: 'utf8' });
    assert.ifError(result.error);
    if (error) {
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, error);
    } else assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  return { cwd, current, registry, catalog, target, other, write, registerImage, registerTrailer, verify };
}

test('image registration appends one inspected record and its bytes', t => {
  const f = fixture(t);
  f.registerImage();
  f.verify(registration);
});

for (const slug of ['target-game', 'new-game']) {
  test(`trailer registration writes exactly the ${slug} bundle`, t => {
    const f = fixture(t);
    f.registerTrailer(slug);
    f.verify(registration);
  });
}

test('registry text edits can update localized captions and alt with inspection intact', t => {
  const f = fixture(t);
  f.current.caption.ja = '新しい説明';
  f.current.alt.en = 'New alt';
  f.write(registryPath, f.registry);
  f.verify(text);
});

const rejects = [
  ['image registration changes existing text', f => {
    f.registerImage();
    f.current.caption.ja = 'Changed';
    f.write(registryPath, f.registry);
  }, /leave every existing record intact/],
  ['image registration submits the wrong bytes', f => {
    const item = f.registerImage();
    f.write('public' + item.path, 'Bad image');
  }, /SHA-256 differs from approval/],
  ['image registration adds an extra file', f => {
    f.registerImage();
    f.write('public/media/cms/extra.png', 'Extra image');
  }, /Unexpected CMS media change/],
  ['trailer registration modifies a different game’s approval', f => {
    f.registerTrailer();
    f.catalog['other-game'].submission.githubApprovalRef = 'CHANGED';
    f.write(catalogPath, f.catalog);
  }, /exactly one game/],
  ['trailer registration removes another game and its files', f => {
    f.registerTrailer();
    delete f.catalog['other-game'];
    f.write(catalogPath, f.catalog);
    for (const path of Object.keys(f.other.files)) rmSync(join(f.cwd, path));
  }, /exactly one game/],
  ['trailer registration deletes an unrelated subtitle without a catalog change', f => {
    f.registerTrailer();
    rmSync(join(f.cwd, 'public' + f.other.entry.captions.en));
  }, /Unexpected CMS media change.*other-game/],
  ['trailer registration overwrites a different game’s video without a catalog change', f => {
    f.registerTrailer();
    f.write('public' + f.other.entry.src, 'Invalid');
  }, /Unexpected CMS media change.*other-game/],
  ['trailer registration changes the legacy approvals', f => {
    f.registerTrailer();
    f.write('src/content/media/web-009a-imp02-approval.json', { files: [], approvalRef: 'CHANGED' });
  }, /Unexpected CMS media change.*approval/],
  ['trailer registration omits a new caption', f => {
    const next = f.registerTrailer();
    rmSync(join(f.cwd, 'public' + next.captions.ja));
  }, /Missing CMS media change.*-ja\.vtt/],
  ['trailer registration retains an old caption', f => {
    f.registerTrailer();
    const path = 'public' + f.target.entry.captions.en;
    f.write(path, f.target.files[path]);
  }, /Missing CMS media change.*-en\.vtt/],
  ['trailer registration submits different bytes of the same size', f => {
    const next = f.registerTrailer();
    const size = next.submission.files.en.size;
    f.write('public' + next.captions.en, 'x'.repeat(size));
  }, /SHA-256 differs from approval/],
  ['trailer registration submits an executable instead of a regular video', f => {
    const next = f.registerTrailer();
    const path = 'public' + next.src;
    rmSync(join(f.cwd, path));
    f.write(path, 'video', 0o755);
  }, /Expected a regular file/],
  ['trailer registration mixes in an image registration', f => {
    f.registerTrailer();
    f.registerImage();
  }, /Unexpected CMS media change/],
];

for (const [name, change, error] of rejects) {
  test(name, t => {
    const f = fixture(t);
    change(f);
    f.verify(registration, error);
  });
}

test('registry text edits reject changed inspection or approval data', t => {
  const f = fixture(t);
  f.current.inspection.sha256 = '0'.repeat(64);
  f.current.githubApprovalRef = 'CHANGED';
  f.write(registryPath, f.registry);
  f.verify(text, /preserve all fixed image records/);
});

test('registry text edits reject file changes even when only captions change in the registry', t => {
  const f = fixture(t);
  f.current.caption.en = 'Edited';
  f.write(registryPath, f.registry);
  f.write('public' + f.current.path, 'Changed image');
  f.verify(text, /Unexpected CMS media change.*current-image/);
});
