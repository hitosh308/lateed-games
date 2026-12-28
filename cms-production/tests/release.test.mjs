import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import layout from '../release-layout.json' with { type: 'json' };
import { stageStatic, successfulMainRun } from '../build-release.mjs';

const sha = 'a'.repeat(40);
const verifier = fileURLToPath(new URL('../verify-release.php', import.meta.url));
const deploy = fileURLToPath(new URL('../deploy-static.sh', import.meta.url));
const run = {
  headSha: sha, headBranch: 'main', event: 'push', status: 'completed', conclusion: 'success',
  url: 'https://github.com/hitosh308/lateed-games/actions/runs/1',
};

function sha256(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

async function stagedRelease(t) {
  const home = await mkdtemp(join(process.cwd(), '.web-010a-release-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dist = join(home, 'dist');
  await mkdir(dist);
  for (const dir of [...Object.keys(layout.directories), 'ja/games']) {
    await mkdir(join(dist, dir));
  }
  for (const path of [...layout.files, '.gitkeep', '_astro/site.css', 'ja/index.html', 'en/index.html',
    'ja/games/index.html', 'media/site.png', 'trailers/trailer.mp4', 'trailers/ja.vtt']) {
    await writeFile(join(dist, path), path === 'robots.txt' ? layout.robots : path);
  }

  const parent = join(home, 'lateed-games-releases');
  await mkdir(parent);
  const site = join(parent, sha);
  await stageStatic(dist, site, sha, run);
  const metadata = join(site, 'release.json');
  return { home, dist, site, staticDir: join(site, 'static'), metadata, approved: sha256(await readFile(metadata)) };
}

function verify(site, approved, candidate = sha) {
  const result = spawnSync('php', [verifier, site, candidate, approved], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

test('release accepts a completed successful main push run for exactly the approved SHA', () => {
  for (const wrong of [
    { headSha: 'b'.repeat(40) }, { headBranch: 'feature' }, { event: 'pull_request' },
    { status: 'in_progress' }, { conclusion: 'failure' }, { url: 'https://example.com/actions/runs/1' },
  ]) {
    assert.equal(successfulMainRun([{ ...run, ...wrong }], sha), undefined);
  }
  assert.equal(successfulMainRun([run], sha), run);
});

test('the site preview is rejected even if a sitemap is added', async (t) => {
  const { home } = await stagedRelease(t);
  const output = join(home, 'preview');
  await assert.rejects(stageStatic('dist', output, sha, run), /Required release file missing: sitemap.xml/);
  const preview = join(home, 'dist');
  await writeFile(join(preview, 'robots.txt'), await readFile('dist/robots.txt'));
  await assert.rejects(stageStatic(preview, output, sha, run), /Preview cannot be staged/);
});

test('a release layout fixture can be staged with a file manifest and keeps CMS files out', async (t) => {
  const { home, dist, site, metadata, approved } = await stagedRelease(t);
  const release = JSON.parse(await readFile(metadata, 'utf8'));
  assert.equal(release.sha, sha);
  assert.equal(release.mode, 'release');
  const manifest = await readFile(join(site, 'SHA256SUMS'), 'utf8');
  assert.equal(release.manifestSha256, sha256(manifest));
  for (const asset of ['ja/index.html', 'robots.txt', 'sitemap.xml', 'media/site.png', 'trailers/trailer.mp4', 'trailers/ja.vtt']) {
    assert.ok(manifest.includes('  ' + asset + '\n'), asset);
  }
  assert.doesNotMatch(manifest, /admin\/|\.gitkeep/);
  const verified = verify(site, approved);
  assert.equal(verified.status, 0, verified.stderr);

  const rejected = join(home, 'bad');
  await mkdir(join(dist, 'admin'));
  await assert.rejects(stageStatic(dist, rejected, sha, run), /Unexpected static file/);
  await rm(join(dist, 'admin'), { recursive: true });
  await mkdir(join(dist, 'ja/empty'));
  await assert.rejects(stageStatic(dist, rejected, sha, run), /Empty static directory/);
  await rm(join(dist, 'ja/empty'), { recursive: true });
  await writeFile(join(dist, 'ja/oauth.php'), '<?php');
  await assert.rejects(stageStatic(dist, rejected, sha, run), /Unexpected static file/);
});

test('deployment validates the complete staged release before invoking rsync', async (t) => {
  const { home, staticDir, approved } = await stagedRelease(t);
  const bin = join(home, 'bin');
  const rsyncLog = join(home, 'rsync.log');
  await mkdir(bin);
  await mkdir(join(home, 'www/lateed-games'), { recursive: true });
  await writeFile(join(bin, 'rsync'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$RSYNC_LOG"\n', { mode: 0o755 });
  const invokeDeploy = () => spawnSync('sh', [deploy, '--dry-run', sha, approved], {
    encoding: 'utf8', env: { ...process.env, HOME: home, PATH: bin + ':' + process.env.PATH, RSYNC_LOG: rsyncLog },
  });

  const extra = join(staticDir, 'ja/extra.html');
  await writeFile(extra, 'unlisted');
  const rejected = invokeDeploy();
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Unexpected static entry/);
  await assert.rejects(readFile(rsyncLog), { code: 'ENOENT' });

  await rm(extra);
  const accepted = invokeDeploy();
  assert.equal(accepted.status, 0, accepted.stderr);
  const calls = (await readFile(rsyncLog, 'utf8')).trim().split('\n');
  assert.equal(calls.length, Object.keys(layout.directories).length + 2);
  assert.match(calls.at(-1), /release\.json/);
});

test('preflight rejects damaged and unexpected staged entries', async (t) => {
  const cases = [
    ['missing file', ({ staticDir }) => rm(join(staticDir, 'ja/games/index.html')), /Missing static file/],
    ['changed content', ({ staticDir }) => writeFile(join(staticDir, 'ja/index.html'), 'changed'), /digest mismatch/],
    ['unsupported file', ({ staticDir }) => writeFile(join(staticDir, 'ja/unlisted.php'), ''), /Unexpected static entry/],
    ['invalid name', ({ staticDir }) => writeFile(join(staticDir, 'ja/invalid\nname.html'), ''), /Invalid name/],
    ['empty extra directory', ({ staticDir }) => mkdir(join(staticDir, 'ja/extra')), /Unexpected static entry/],
    ['special file', ({ staticDir }) => {
      execFileSync('mkfifo', [join(staticDir, 'ja/fifo.html')]);
    }, /Unexpected static entry/],
    ['symbolic file', async ({ staticDir }) => {
      await rm(join(staticDir, 'ja/index.html'));
      await symlink('../index.html', join(staticDir, 'ja/index.html'));
    }, /Symbolic link/],
    ['symbolic directory', async ({ staticDir, home }) => {
      const original = join(staticDir, 'ja');
      const target = join(home, 'elsewhere');
      await rename(original, target);
      await symlink(target, original);
    }, /Symbolic link/],
    ['extra release wrapper file', ({ site }) => writeFile(join(site, 'extra.txt'), ''), /Unexpected or missing release entries/],
    ['preview metadata', async ({ metadata }) => {
      await writeFile(metadata, (await readFile(metadata, 'utf8')).replace('"release"', '"preview"'));
    }, /Expected production release metadata/, true],
    ['preview robots with a valid manifest', async ({ site, staticDir, metadata }) => {
      const robots = 'User-agent: *\nDisallow: /\n';
      await writeFile(join(staticDir, 'robots.txt'), robots);
      const manifestPath = join(site, 'SHA256SUMS');
      const manifest = (await readFile(manifestPath, 'utf8')).replace(
        /^[a-f0-9]{64}  robots\.txt$/m, sha256(robots) + '  robots.txt',
      );
      await writeFile(manifestPath, manifest);
      const release = JSON.parse(await readFile(metadata, 'utf8'));
      await writeFile(metadata, JSON.stringify({ ...release, manifestSha256: sha256(manifest) }));
    }, /Preview cannot be deployed/, true],
    ['changed release marker', ({ metadata }) => writeFile(metadata, '{}'), /differs from the approved/],
    ['changed manifest', ({ site }) => writeFile(join(site, 'SHA256SUMS'), '\n'), /manifest digest mismatch/],
  ];
  for (const [name, mutate, reason, reapprove] of cases) {
    await t.test(name, async (subtest) => {
      const fixture = await stagedRelease(subtest);
      await mutate(fixture);
      const result = verify(fixture.site, reapprove ? sha256(await readFile(fixture.metadata)) : fixture.approved);
      assert.equal(result.status, 1);
      assert.match(result.stderr, reason);
    });
  }
});

test('preflight validates manifest syntax, path scope and the approved commit', async (t) => {
  const { site, metadata, approved } = await stagedRelease(t);
  const manifestPath = join(site, 'SHA256SUMS');
  const original = await readFile(manifestPath, 'utf8');
  assert.equal(verify(site, approved, 'b'.repeat(40)).status, 1);

  const paths = ['../index.html', '/index.html', 'ja/../index.html', 'ja/.hidden.html', 'ja//index.html', 'ja/extra.php', 'ja/trailer.mp4', 'trailers/index.html', 'admin/index.html', 'ja/index.html'];
  const additions = [...paths.map(path => 'a'.repeat(64) + '  ' + path), 'invalid  ja/index.html'];
  for (const addition of additions) {
    const manifest = original + addition + '\n';
    const release = JSON.stringify({ mode: 'release', sha, ci: run.url, manifestSha256: sha256(manifest) });
    await writeFile(manifestPath, manifest);
    await writeFile(metadata, release);
    const result = verify(site, sha256(release));
    assert.equal(result.status, 1, addition);
    assert.match(result.stderr, /Malformed manifest entry|Unexpected or duplicate manifest path/);
  }
});

test('real rsync supports dry-run, locking, deployment history, interrupted recovery and rollback', async (t) => {
  const { home, dist, approved } = await stagedRelease(t);
  const releases = join(home, 'lateed-games-releases');
  const newer = 'b'.repeat(40);
  await cp(dist, join(home, 'next-dist'), { recursive: true });
  const next = join(home, 'next-dist');
  await writeFile(join(next, 'ja/index.html'), 'next version');
  await rm(join(next, 'ja/games'), { recursive: true });
  await writeFile(join(next, 'trailers/en.vtt'), 'new track');
  const nextSite = join(releases, newer);
  await stageStatic(next, nextSite, newer, { ...run, headSha: newer });
  const nextApproved = sha256(await readFile(join(nextSite, 'release.json')));

  const web = join(home, 'www/lateed-games');
  const protectedPaths = [
    join(web, '.htaccess'), join(web, 'admin/index.html'), join(web, 'cms-oauth/callback.php'),
    join(home, 'lateed-games-private/oauth.json'), join(home, 'www/shikakumo/index.html'),
  ];
  for (const path of protectedPaths) {
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, 'owner-managed');
  }
  const history = join(releases, '.deploy-history');
  const pending = join(releases, '.deploy-pending');
  const lock = join(releases, '.deploy-lock');
  const invoke = (args, env = {}) => spawnSync('sh', [deploy, ...args], {
    encoding: 'utf8', env: { ...process.env, HOME: home, ...env },
  });
  const ok = (args, env) => {
    const result = invoke(args, env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  };
  const refuses = (args, reason, env) => {
    const result = invoke(args, env);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, reason);
  };
  const assertMissing = (path) => assert.rejects(readFile(path), { code: 'ENOENT' });

  await mkdir(lock);
  refuses(['--apply', sha, approved], /holds the lock/);
  await rm(lock, { recursive: true });
  await symlink(join(home, 'www/shikakumo/index.html'), join(web, 'index.html'));
  refuses(['--apply', sha, approved], /Unexpected live file type/);
  await rm(join(web, 'index.html'));

  assert.match(ok(['--dry-run', sha, approved]), /trailer\.mp4/);
  assert.deepEqual((await readdir(web)).sort(), ['.htaccess', 'admin', 'cms-oauth']);
  await assertMissing(history);
  ok(['--apply', sha, approved]);
  refuses(['--rollback'], /No previous successful release/);
  const firstHistory = await readFile(history, 'utf8');

  // Fail after earlier directory changes have run, and verify recovery to the recorded success.
  const bin = join(home, 'bin');
  await mkdir(bin);
  const rsync = execFileSync('sh', ['-c', 'command -v rsync'], { encoding: 'utf8' }).trim();
  await writeFile(join(bin, 'rsync'), `#!/bin/sh
case " $* " in
  *" --dry-run "*) ;;
  *" release.json "*|*"/release.json "*) echo 'interrupted copy' >&2; exit 1 ;;
esac
exec "$REAL_RSYNC" "$@"
`, { mode: 0o755 });
  refuses(['--apply', newer, nextApproved], /interrupted copy/, {
    PATH: bin + ':' + process.env.PATH, REAL_RSYNC: rsync,
  });
  assert.match(await readFile(pending, 'utf8'), new RegExp(newer));
  assert.equal(await readFile(history, 'utf8'), firstHistory);
  assert.equal(await readFile(join(web, 'ja/index.html'), 'utf8'), 'next version');
  ok(['--rollback']);
  await assertMissing(pending);
  assert.equal(await readFile(join(web, 'ja/index.html'), 'utf8'), 'ja/index.html');
  assert.equal(await readFile(history, 'utf8'), firstHistory);

  ok(['--apply', newer, nextApproved]);
  await assertMissing(join(web, 'ja/games/index.html'));
  assert.equal(await readFile(join(web, 'trailers/en.vtt'), 'utf8'), 'new track');
  ok(['--rollback-dry-run']);
  assert.equal(JSON.parse(await readFile(join(web, 'release.json'))).sha, newer);
  ok(['--rollback']);
  await assertMissing(join(web, 'trailers/en.vtt'));
  assert.equal(await readFile(join(web, 'ja/games/index.html'), 'utf8'), 'ja/games/index.html');
  assert.equal(await readFile(join(web, 'trailers/trailer.mp4'), 'utf8'), 'trailers/trailer.mp4');
  const rows = (await readFile(history, 'utf8')).trim().split('\n');
  assert.deepEqual(rows.map(row => row.split(' ').slice(1, 3)), [
    ['--apply', sha], ['--apply', newer], ['--rollback', sha],
  ]);
  for (const path of protectedPaths) assert.equal(await readFile(path, 'utf8'), 'owner-managed');
});
