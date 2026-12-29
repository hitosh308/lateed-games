import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stageStatic } from '../build-release.mjs';
import { packageRelease, signRelease } from '../package-static-release.mjs';
import layout from '../release-layout.json' with { type: 'json' };

const repo = 'https://github.com/hitosh308/lateed-games';
const deploy = fileURLToPath(new URL('../deploy-static.sh', import.meta.url));
const poll = fileURLToPath(new URL('./release-pull-fixture.php', import.meta.url));
const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });

async function setup(t) {
  const home = await mkdtemp(join(process.cwd(), '.web-015a-release-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const releases = join(home, 'lateed-games-releases');
  await mkdir(releases, { mode: 0o700 });
  const web = join(home, 'www/lateed-games');
  const protectedFiles = [
    join(web, '.htaccess'), join(web, 'admin/.htaccess'), join(web, 'admin/index.html'),
    join(web, 'cms-oauth/callback.php'), join(home, 'lateed-games-private/oauth.json'),
    join(home, 'www/shikakumo/index.html'),
  ];
  for (const path of protectedFiles) {
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, 'outside deployment scope');
  }
  await writeFile(join(home, 'fixture-public.pem'), publicKey);
  const run = (command, args, env) => spawnSync(command, args, {
    env: { ...process.env, HOME: home, ...env }, encoding: 'utf8',
  });
  function control(operation) {
    const result = run('sh', [deploy, operation]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  async function pull(fixture, env) {
    await writeFile(join(home, 'remote.json'), JSON.stringify(fixture));
    await writeFile(join(home, 'requests'), '');
    const result = run('php', [poll], env);
    const calls = (await readFile(join(home, 'requests'), 'utf8')).trim().split('\n').filter(Boolean);
    assert.ifError(result.error);
    return { ...result, calls };
  }
  const live = () => readFile(join(web, 'ja/index.html'), 'utf8');
  const history = () => readFile(join(releases, '.deploy-history'), 'utf8');
  async function assertProtected() {
    for (const file of protectedFiles) assert.equal(await readFile(file, 'utf8'), 'outside deployment scope');
  }
  return { home, releases, web, control, pull, live, history, assertProtected };
}

async function publication(home, sequence, digit, mutate) {
  const sha = digit.repeat(40);
  const ci = repo + '/actions/runs/' + sequence;
  const tag = `lateed-static-${sequence}-${sha}`;
  const output = join(home, 'bundle-' + sequence);
  const dist = join(output, 'dist');
  await mkdir(dist, { recursive: true });
  for (const path of ['_astro/site.css', 'ja/index.html', 'en/index.html', 'media/logo.png', 'trailers/video.mp4']) {
    await mkdir(join(dist, path, '..'), { recursive: true });
    await writeFile(join(dist, path), 'version ' + digit);
  }
  for (const path of layout.files) await writeFile(join(dist, path), path === 'robots.txt' ? layout.robots : digit);
  const site = join(output, 'site');
  await stageStatic(dist, site, sha, {
    url: ci, headSha: sha, headBranch: 'main', event: 'push', status: 'completed', conclusion: 'success',
  });
  await packageRelease(site, output, sha);
  const archive = join(output, 'lateed-static.zip');
  const descriptor = join(output, 'publication.json');
  if (mutate) {
    await mutate({ site, archive });
    const bytes = await readFile(archive);
    const fields = JSON.parse(await readFile(descriptor));
    await writeFile(descriptor, JSON.stringify({
      ...fields, size: bytes.length, zipSha256: createHash('sha256').update(bytes).digest('hex'),
    }));
  }
  await signRelease(output, sha, String(sequence), privateKey);
  const { zipSha256, size } = JSON.parse(await readFile(descriptor));
  return {
    archive,
    ref: { ref: 'refs/tags/' + tag, object: { type: 'commit', sha } },
    release: {
      tag_name: tag, draft: false, prerelease: false, immutable: true, html_url: repo + '/releases/tag/' + tag,
      body: await readFile(join(output, 'release-notes.json'), 'utf8'),
      assets: [{
        name: 'lateed-static.zip', size, state: 'uploaded', digest: 'sha256:' + zipSha256,
        browser_download_url: repo + '/releases/download/' + tag + '/lateed-static.zip',
      }],
    },
  };
}

function ok(result, calls) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.calls.length, calls, result.stdout + result.stderr);
}

test('pull installs and updates a verified release, skips repeats and holds rollback across resume', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const second = await publication(f.home, 2, 'b');
  const third = await publication(f.home, 3, 'c');
  ok(await f.pull(first), 0);
  f.control('--pull-resume');
  ok(await f.pull(first), 3);
  assert.equal(await f.live(), 'version a');
  const original = await f.history();
  ok(await f.pull(first), 1);
  assert.equal(await f.history(), original);
  ok(await f.pull(second), 3);
  assert.equal(await f.live(), 'version b');

  f.control('--rollback-dry-run');
  assert.equal(await f.live(), 'version b');
  f.control('--rollback');
  assert.equal(await f.live(), 'version a');
  const rolledBack = await f.history();
  ok(await f.pull(second), 0);
  f.control('--pull-resume');
  ok(await f.pull(second), 1);
  ok(await f.pull(first), 1);
  assert.equal(await f.history(), rolledBack);
  assert.equal(await f.live(), 'version a');

  ok(await f.pull(third), 3);
  assert.equal(await f.live(), 'version c');
  assert.deepEqual((await f.history()).trim().split('\n').map(row => row.split(' ')[1]),
    ['--apply-pull', '--apply-pull', '--rollback', '--apply-pull']);
  await f.assertProtected();
});

test('pull keeps the site on missing releases, transport failure, rate limits or lock contention', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const second = await publication(f.home, 2, 'b');
  f.control('--pull-resume');
  ok(await f.pull(first), 3);
  const history = await f.history();
  ok(await f.pull({ ...second, status: 404 }), 1);
  ok(await f.pull({ ...second, release: { tag_name: 'unrelated' } }), 1);
  ok(await f.pull({ ...second, busy: true }), 0);
  for (const [variant, reason] of [
    [{ status: 403 }, /HTTP 403/], [{ status: 429 }, /HTTP 429/],
    [{ offline: true }, /transport failure/], [{ zipStatus: 503 }, /HTTP 503/],
  ]) {
    const result = await f.pull({ ...second, ...variant });
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
  }
  const lock = join(f.releases, '.deploy-lock');
  await mkdir(lock);
  const locked = await f.pull(second);
  assert.equal(locked.status, 1);
  assert.match(locked.stderr, /holds the lock/);
  await rm(lock, { recursive: true });
  assert.equal(await f.live(), 'version a');
  assert.equal(await f.history(), history);
  ok(await f.pull(second), 3);
  assert.equal(await f.live(), 'version b');
  await f.assertProtected();
});

test('pull rejects unsigned, mutable, misdirected, damaged and malformed releases before deployment', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const second = await publication(f.home, 2, 'b');
  f.control('--pull-resume');
  ok(await f.pull(first), 3);
  const history = await f.history();

  const changedZip = join(f.home, 'changed.zip');
  const bytes = await readFile(second.archive);
  bytes[0] ^= 1;
  await writeFile(changedZip, bytes);
  const badZips = [
    ['junk ZIP', async ({ archive }) => writeFile(archive, 'not an archive'), /Invalid release ZIP/],
    ['traversal', async ({ site, archive }) => {
      await writeFile(join(site, '../escape.html'), 'outside');
      execFileSync('zip', ['-q', archive, '../escape.html'], { cwd: site });
    }, /Invalid ZIP entry path/],
    ['symlink', async ({ site, archive }) => {
      await symlink('index.html', join(site, 'static/ja/link.html'));
      execFileSync('zip', ['-qy', archive, 'static/ja/link.html'], { cwd: site });
    }, /Unexpected ZIP entry/],
    ['executable name', async ({ site, archive }) => {
      await writeFile(join(site, 'static/ja/run.php.html'), 'unexpected');
      execFileSync('zip', ['-q', archive, 'static/ja/run.php.html'], { cwd: site });
    }, /Unexpected ZIP entry/],
    ['extra permitted path', async ({ site, archive }) => {
      await writeFile(join(site, 'static/ja/extra.html'), 'unlisted');
      execFileSync('zip', ['-q', archive, 'static/ja/extra.html'], { cwd: site });
    }, /Unexpected static entry/],
    ['missing file', ({ site, archive }) => {
      execFileSync('zip', ['-qd', archive, 'static/ja/index.html'], { cwd: site });
    }, /Missing static file/],
    ['altered content', async ({ site, archive }) => {
      await writeFile(join(site, 'static/ja/index.html'), 'wrong bytes');
      execFileSync('zip', ['-q', archive, 'static/ja/index.html'], { cwd: site });
    }, /Static file digest mismatch/],
  ];

  const badMetadata = [
    [{ ...second, release: { ...second.release, immutable: false } }, /immutable release/],
    [{ ...second, release: { ...second.release, body: '{}' } }, /signature/],
    [{ ...second, ref: { ...second.ref, object: first.ref.object } }, /signed commit/],
    [{ ...second, release: { ...second.release, assets: [...second.release.assets, {}] } }, /signed publication/],
    [{ ...second, archive: changedZip }, /ZIP digest/],
  ];
  for (const [fixture, reason] of badMetadata) {
    const result = await f.pull(fixture);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
  }
  for (const [index, [name, mutate, reason]] of badZips.entries()) {
    await t.test(name, async () => {
      const result = await f.pull(await publication(f.home, index + 3, 'b', mutate));
      assert.equal(result.status, 1);
      assert.match(result.stderr, reason);
    });
  }
  assert.equal(await f.live(), 'version a');
  assert.equal(await f.history(), history);
  assert.deepEqual((await readdir(f.releases)).filter(name => name.startsWith('.pull-')).sort(),
    ['.pull-attempted', '.pull-enabled', '.pull-lock']);
  await f.assertProtected();
});

test('a failed live write stops subsequent polls and rollback consumes the failed publication', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const second = await publication(f.home, 2, 'b');
  f.control('--pull-resume');
  ok(await f.pull(first), 3);
  const history = await f.history();
  const bin = join(f.home, 'bin');
  await mkdir(bin);
  const rsync = execFileSync('sh', ['-c', 'command -v rsync'], { encoding: 'utf8' }).trim();
  await writeFile(join(bin, 'rsync'), `#!/bin/sh
case " $* " in
  *" --dry-run "*) ;;
  *"/release.json "*) exit 1 ;;
esac
exec "$REAL_RSYNC" "$@"
`, { mode: 0o755 });
  const failed = await f.pull(second, { PATH: bin + ':' + process.env.PATH, REAL_RSYNC: rsync });
  assert.equal(failed.status, 1);
  assert.equal(await f.history(), history);
  const nextPoll = await f.pull(second);
  assert.equal(nextPoll.status, 1);
  assert.equal(nextPoll.calls.length, 0);
  assert.match(nextPoll.stderr, /Deployment interrupted/);
  f.control('--rollback');
  assert.equal(await f.live(), 'version a');
  f.control('--pull-resume');
  ok(await f.pull(second), 1);
  assert.equal(await f.history(), history);
  await f.assertProtected();
});
