import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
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
  const executeControl = (...args) => run('sh', [deploy, ...args]);
  function control(operation) {
    const result = executeControl(operation);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  async function invokePull(fixture, args, env) {
    await writeFile(join(home, 'remote.json'), JSON.stringify(fixture));
    await writeFile(join(home, 'requests'), '');
    await writeFile(join(home, 'https-requests'), '');
    const result = run('php', [poll, ...args], env);
    const calls = (await readFile(join(home, 'requests'), 'utf8')).trim().split('\n').filter(Boolean);
    const httpsCalls = (await readFile(join(home, 'https-requests'), 'utf8')).trim().split('\n').filter(Boolean);
    assert.ifError(result.error);
    return { ...result, calls, httpsCalls };
  }
  const live = () => readFile(join(web, 'ja/index.html'), 'utf8');
  const history = () => readFile(join(releases, '.deploy-history'), 'utf8');
  async function assertProtected() {
    for (const file of protectedFiles) assert.equal(await readFile(file, 'utf8'), 'outside deployment scope');
  }
  return {
    home, releases, web, control, executeControl, live, history, assertProtected,
    pull: (fixture, env) => invokePull(fixture, [], env),
    recheck: https => invokePull({ https }, ['--verify-https']),
  };
}

async function publication(home, sequence, digit, { mutate, ciRun = sequence } = {}) {
  const sha = digit.repeat(40);
  const ci = repo + '/actions/runs/' + ciRun;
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
      const result = await f.pull(await publication(f.home, index + 3, 'b', { mutate }));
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

const publicPaths = ['/release.json', '/ja/', '/en/'];

test('a new publication of the same SHA and metadata acknowledges the run without rewriting files or history', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const repeat = await publication(f.home, 2, 'a', { ciRun: 1 });
  f.control('--pull-resume');
  const initial = await f.pull(first);
  ok(initial, 3);
  assert.deepEqual(initial.httpsCalls, publicPaths);
  assert.match(initial.stdout, /File deployment verified:[\s\S]+Public HTTPS verified:/);

  const history = await f.history();
  const paths = [
    join(f.web, 'release.json'), join(f.web, 'ja/index.html'), join(f.releases, 'a'.repeat(40), 'release.json'),
  ];
  const before = await Promise.all(paths.map(path => stat(path, { bigint: true })));

  const renewed = await f.pull(repeat);
  ok(renewed, 3);
  assert.match(renewed.stdout, /File deployment already current:[\s\S]+Public HTTPS verified:/);
  assert.deepEqual(renewed.httpsCalls, publicPaths);
  assert.equal(await f.history(), history);
  for (const [index, path] of paths.entries()) {
    const after = await stat(path, { bigint: true });
    assert.equal(after.ino, before[index].ino);
    assert.equal(after.mtimeNs, before[index].mtimeNs);
  }
  assert.equal(await readFile(join(f.releases, '.pull-attempted'), 'utf8'), '2\n');
  const repeatedPoll = await f.pull(repeat);
  ok(repeatedPoll, 1);
  assert.deepEqual(repeatedPoll.httpsCalls, []);
});

test('after rollback the old publication is skipped and a new publication of identical staged bytes can deploy', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const second = await publication(f.home, 2, 'b');
  const republished = await publication(f.home, 3, 'b', { ciRun: 2 });
  f.control('--pull-resume');
  ok(await f.pull(first), 3);
  ok(await f.pull(second), 3);
  f.control('--rollback');
  const rolledBack = await f.history();
  const originalStaging = join(f.releases, 'b'.repeat(40), 'release.json');
  const original = await readFile(originalStaging);
  assert.equal(await f.live(), 'version a');

  f.control('--pull-resume');
  const old = await f.pull(second);
  ok(old, 1);
  assert.deepEqual(old.httpsCalls, []);
  assert.equal(await f.history(), rolledBack);
  const reapplied = await f.pull(republished);
  ok(reapplied, 3);
  assert.deepEqual(reapplied.httpsCalls, publicPaths);
  assert.equal(await f.live(), 'version b');
  assert.deepEqual(await readFile(originalStaging), original);
  const added = (await f.history()).slice(rolledBack.length).trim().split(' ');
  assert.deepEqual(added.slice(1), ['--apply-pull', 'b'.repeat(40), createHash('sha256').update(original).digest('hex')]);

  f.control('--rollback');
  assert.equal(await f.live(), 'version a');
  await f.assertProtected();
});

test('different metadata for an existing SHA preserves both staging and rollback history', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const conflict = await publication(f.home, 2, 'a');
  const newer = await publication(f.home, 3, 'b');
  const sha = 'a'.repeat(40);
  const target = join(f.releases, sha);
  await cp(join(f.home, 'bundle-1/site'), target, { recursive: true });
  const original = await readFile(join(target, 'release.json'));
  f.control('--pull-resume');

  const stagingOnly = await f.pull(conflict);
  assert.equal(stagingOnly.status, 1);
  assert.match(stagingOnly.stderr, /Existing staged release .* was preserved: Release metadata differs/);
  assert.deepEqual(await readFile(join(target, 'release.json')), original);
  await assert.rejects(f.history(), { code: 'ENOENT' });

  ok(await f.pull(first), 3);
  const sameActiveSha = await f.pull(conflict);
  assert.equal(sameActiveSha.status, 1);
  assert.match(sameActiveSha.stderr, /Release metadata conflict .* history has a different hash/);
  assert.deepEqual(await readFile(join(f.web, 'release.json')), original);
  assert.equal(await readFile(join(f.releases, '.pull-attempted'), 'utf8'), '1\n');
  ok(await f.pull(newer), 3);
  const history = await f.history();

  // A lost rollback directory does not permit replacing its recorded identity.
  const backup = join(f.home, 'backup');
  await rename(target, backup);
  const withMissingStaging = await f.pull(await publication(f.home, 4, 'a'));
  assert.equal(withMissingStaging.status, 1);
  assert.match(withMissingStaging.stderr, /Release metadata conflict .* history has a different hash/);
  await assert.rejects(stat(target), { code: 'ENOENT' });
  assert.equal(await f.live(), 'version b');
  assert.equal(await f.history(), history);
  await rename(backup, target);
  f.control('--rollback');
  assert.equal(await f.live(), 'version a');
  assert.deepEqual(await readFile(join(target, 'release.json')), original);
  await f.assertProtected();
});

test('HTTPS anomalies retain the file deployment, stop later polls, and support a read-only public recheck', async (t) => {
  const variants = [
    ['stale SHA', { '/release.json': { body: JSON.stringify({ sha: 'a'.repeat(40) }) } },
      /release\.json does not serve the expected SHA/, ['/release.json']],
    ['same SHA and wrong digest', { '/release.json': { body: JSON.stringify({ sha: 'b'.repeat(40) }) } },
      /release\.json does not match the expected SHA-256/, ['/release.json']],
    ['redirect', { '/ja/': { status: 302 } }, /\/ja\/ returned HTTP 302/, ['/release.json', '/ja/']],
    ['English endpoint unavailable', { '/en/': { status: 503 } }, /\/en\/ returned HTTP 503/, publicPaths],
    ['transport error', { '/release.json': { offline: true } }, /HTTPS transport failure/, ['/release.json']],
  ];
  for (const [name, https, reason, requests] of variants) {
    await t.test(name, async (subtest) => {
      const f = await setup(subtest);
      const first = await publication(f.home, 1, 'a');
      const second = await publication(f.home, 2, 'b');
      const third = await publication(f.home, 3, 'c');
      f.control('--pull-resume');
      ok(await f.pull(first), 3);

      const failed = await f.pull({ ...second, https });
      assert.equal(failed.status, 1);
      assert.match(failed.stdout, /File deployment verified:/);
      assert.doesNotMatch(failed.stdout, /Public HTTPS verified:/);
      assert.match(failed.stderr, reason);
      assert.deepEqual(failed.httpsCalls, requests);
      assert.equal(await f.live(), 'version b');
      const history = await f.history();
      assert.match(history.split('\n').at(-2), new RegExp('b'.repeat(40)));
      await stat(join(f.releases, '.https-pending'));
      await assert.rejects(stat(join(f.releases, '.deploy-pending')), { code: 'ENOENT' });
      await assert.rejects(stat(join(f.releases, '.pull-enabled')), { code: 'ENOENT' });
      const refused = f.executeControl('--pull-resume');
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /Recheck public HTTPS/);
      const stopped = await f.pull(third);
      ok(stopped, 0);
      assert.deepEqual(stopped.httpsCalls, []);

      // Even a failed recheck runs only HTTPS, preserving the local files and history.
      const failedRecheck = await f.recheck(https);
      assert.equal(failedRecheck.status, 1);
      assert.deepEqual(failedRecheck.calls, []);
      assert.equal(await f.history(), history);
      const checked = await f.recheck({});
      ok(checked, 0);
      assert.match(checked.stdout, /Public HTTPS verified:/);
      assert.doesNotMatch(checked.stdout, /File deployment verified:/);
      assert.deepEqual(checked.httpsCalls, publicPaths);
      await assert.rejects(stat(join(f.releases, '.https-pending')), { code: 'ENOENT' });
      assert.equal(await f.history(), history);
      ok(await f.pull(third), 0);
      f.control('--pull-resume');
      ok(await f.pull(third), 3);
      assert.equal(await f.live(), 'version c');
      await f.assertProtected();
    });
  }
});

test('after a failed HTTPS check, rollback and recheck use the restored release exactly', async (t) => {
  const f = await setup(t);
  const first = await publication(f.home, 1, 'a');
  const second = await publication(f.home, 2, 'b');
  f.control('--pull-resume');
  ok(await f.pull(first), 3);
  const oldMetadata = await readFile(join(f.web, 'release.json'), 'utf8');
  const failed = await f.pull({ ...second, https: { '/en/': { status: 404 } } });
  assert.equal(failed.status, 1);
  const newMetadata = await readFile(join(f.web, 'release.json'), 'utf8');

  f.control('--rollback');
  assert.equal(await f.live(), 'version a');
  assert.equal(await readFile(join(f.web, 'release.json'), 'utf8'), oldMetadata);
  const againstWrongVersion = await f.recheck({ '/release.json': { body: newMetadata } });
  assert.equal(againstWrongVersion.status, 1);
  assert.match(againstWrongVersion.stderr, /does not serve the expected SHA/);

  const checked = await f.recheck({});
  ok(checked, 0);
  assert.match(checked.stdout, new RegExp('Public HTTPS verified: ' + 'a'.repeat(40)));
  f.control('--pull-resume');
  const repeat = await f.pull(second);
  ok(repeat, 1);
  assert.deepEqual(repeat.httpsCalls, []);
  assert.equal(await f.live(), 'version a');
});
