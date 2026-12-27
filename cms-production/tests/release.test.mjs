import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageStatic, successfulMainRun } from '../build-release.mjs';

const sha = 'a'.repeat(40);
const run = {
  headSha: sha, headBranch: 'main', event: 'push', status: 'completed', conclusion: 'success',
  url: 'https://github.com/hitosh308/lateed-games/actions/runs/1',
};

test('release accepts a completed successful main push run for exactly the approved SHA', () => {
  for (const wrong of [
    { headSha: 'b'.repeat(40) }, { headBranch: 'feature' }, { event: 'pull_request' },
    { status: 'in_progress' }, { conclusion: 'failure' },
  ]) {
    assert.equal(successfulMainRun([{ ...run, ...wrong }], sha), undefined);
  }
  assert.equal(successfulMainRun([run], sha), run);
});

test('the built site can be staged with a file manifest and keeps CMS files out', async () => {
  const scratch = await mkdtemp(join(process.cwd(), '.web-010a-release-'));
  try {
    const dist = join(scratch, 'dist');
    await cp('dist', dist, { recursive: true });
    const output = join(scratch, 'site');
    await stageStatic(dist, output, sha, run);
    const release = JSON.parse(await readFile(join(output, 'release.json'), 'utf8'));
    assert.equal(release.sha, sha);
    const manifest = await readFile(join(output, 'SHA256SUMS'), 'utf8');
    assert.equal(release.manifestSha256, createHash('sha256').update(manifest).digest('hex'));
    assert.match(manifest, /^[a-f0-9]+  ja\/index\.html$/m);
    assert.doesNotMatch(manifest, /admin\/|\.gitkeep/);

    await mkdir(join(dist, 'admin'));
    await assert.rejects(stageStatic(dist, join(scratch, 'bad'), sha, run), /Unexpected Astro build roots/);
    await rm(join(dist, 'admin'), { recursive: true });
    await writeFile(join(dist, 'ja', 'oauth.php'), '<?php');
    await assert.rejects(stageStatic(dist, join(scratch, 'bad'), sha, run), /Unexpected static file/);
  } finally {
    await rm(scratch, { recursive: true });
  }
});
