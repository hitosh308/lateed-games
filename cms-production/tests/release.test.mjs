import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  for (const dir of ['_astro', 'ja', 'en', 'ja/games']) {
    await mkdir(join(dist, dir));
  }
  for (const path of ['index.html', '404.html', '.gitkeep', '_astro/site.css', 'ja/index.html', 'en/index.html', 'ja/games/index.html']) {
    await writeFile(join(dist, path), path);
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
    { status: 'in_progress' }, { conclusion: 'failure' },
  ]) {
    assert.equal(successfulMainRun([{ ...run, ...wrong }], sha), undefined);
  }
  assert.equal(successfulMainRun([run], sha), run);
});

test('the site preview with registered media is rejected by the release layout', async (t) => {
  const scratch = await mkdtemp(join(process.cwd(), '.web-010a-release-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  await assert.rejects(stageStatic('dist', join(scratch, 'site'), sha, run), /Unexpected Astro build roots: .*\bmedia\b/);
});

test('a release layout fixture can be staged with a file manifest and keeps CMS files out', async (t) => {
  const { home, dist, site, metadata, approved } = await stagedRelease(t);
  const release = JSON.parse(await readFile(metadata, 'utf8'));
  assert.equal(release.sha, sha);
  const manifest = await readFile(join(site, 'SHA256SUMS'), 'utf8');
  assert.equal(release.manifestSha256, sha256(manifest));
  assert.match(manifest, /^[a-f0-9]+  ja\/index\.html$/m);
  assert.doesNotMatch(manifest, /admin\/|\.gitkeep/);
  const verified = verify(site, approved);
  assert.equal(verified.status, 0, verified.stderr);

  const rejected = join(home, 'bad');
  await mkdir(join(dist, 'admin'));
  await assert.rejects(stageStatic(dist, rejected, sha, run), /Unexpected Astro build roots/);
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
  const invokeDeploy = () => spawnSync('sh', [deploy, sha, approved], {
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
  assert.equal(calls.length, 5);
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
    ['changed release marker', ({ metadata }) => writeFile(metadata, '{}'), /differs from the approved/],
    ['changed manifest', ({ site }) => writeFile(join(site, 'SHA256SUMS'), '\n'), /manifest digest mismatch/],
  ];
  for (const [name, mutate, reason] of cases) {
    await t.test(name, async (subtest) => {
      const fixture = await stagedRelease(subtest);
      await mutate(fixture);
      const result = verify(fixture.site, fixture.approved);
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

  const paths = ['../index.html', '/index.html', 'ja/../index.html', 'ja/.hidden.html', 'ja//index.html', 'ja/extra.php', 'admin/index.html', 'ja/index.html'];
  const additions = [...paths.map(path => 'a'.repeat(64) + '  ' + path), 'invalid  ja/index.html'];
  for (const addition of additions) {
    const manifest = original + addition + '\n';
    const release = JSON.stringify({ sha, ci: run.url, manifestSha256: sha256(manifest) });
    await writeFile(manifestPath, manifest);
    await writeFile(metadata, release);
    const result = verify(site, sha256(release));
    assert.equal(result.status, 1, addition);
    assert.match(result.stderr, /Malformed manifest entry|Unexpected or duplicate manifest path/);
  }
});
