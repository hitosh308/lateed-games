import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

const workflow = parse(await readFile(new URL('../workflows/publish-static.yml', import.meta.url), 'utf8'));
const repository = 'hitosh308/lateed-games';
const approved = 'a'.repeat(40);
const newMain = 'b'.repeat(40);

async function runGate(t, job, step, mainTips, ciSha = approved) {
  const temp = await mkdtemp(join(tmpdir(), 'publish-static-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const bin = join(temp, 'bin');
  const bundle = join(temp, 'static-publication');
  await mkdir(bin);
  await mkdir(bundle);
  await writeFile(join(temp, 'main-tips'), mainTips.join('\n') + '\n');
  await writeFile(join(temp, 'requests'), '');
  await writeFile(join(bundle, 'publication.json'), JSON.stringify({
    ci: `https://github.com/${repository}/actions/runs/7`, zipSha256: 'c'.repeat(64), size: 42,
  }));
  await writeFile(join(bin, 'git'), `#!/bin/sh
set -eu
test "$*" = "ls-remote --exit-code https://github.com/$GITHUB_REPOSITORY.git refs/heads/main"
head -n 1 "$RUNNER_TEMP/main-tips" | awk '{ printf "%s\\trefs/heads/main\\n", $0 }'
sed '1d' "$RUNNER_TEMP/main-tips" > "$RUNNER_TEMP/next-tips"
mv "$RUNNER_TEMP/next-tips" "$RUNNER_TEMP/main-tips"
`, { mode: 0o700 });
  await writeFile(join(bin, 'gh'), `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$RUNNER_TEMP/requests"
case "$*" in
  "api repos/$GITHUB_REPOSITORY/actions/runs/7")
    printf '%s\\n' '{"path":".github/workflows/ci.yml","head_repository":{"full_name":"${repository}"},"head_branch":"main","head_sha":"${ciSha}","event":"push","status":"completed","conclusion":"success"}' ;;
  "api --method POST repos/$GITHUB_REPOSITORY/git/refs "*|"release create "*) ;;
  "release view "*) echo "https://api.github.com/repos/$GITHUB_REPOSITORY/releases/9" ;;
  "api https://api.github.com/repos/$GITHUB_REPOSITORY/releases/9")
    echo '{"draft":true,"assets":[{"name":"lateed-static.zip","state":"uploaded","digest":"sha256:${'c'.repeat(64)}","size":42}]}' ;;
  "api --method PATCH https://api.github.com/repos/$GITHUB_REPOSITORY/releases/9 "*)
    echo '{"immutable":true,"draft":false,"prerelease":false}' ;;
  *) exit 2 ;;
esac
`, { mode: 0o700 });
  const script = join(temp, 'gate.sh');
  await writeFile(script, workflow.jobs[job].steps.find(entry => entry.name === step).run);
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: {
      PATH: bin + ':' + process.env.PATH,
      RUNNER_TEMP: temp,
      GITHUB_REPOSITORY: repository,
      GITHUB_SHA: approved,
      APPROVED_SHA: approved,
      GITHUB_RUN_NUMBER: '5',
    },
  });
  assert.ifError(result.error);
  return { ...result, requests: await readFile(join(temp, 'requests'), 'utf8') };
}

test('input-free manual dispatch shares one immutable event SHA with both checkouts', () => {
  assert.deepEqual(workflow.on, { workflow_dispatch: null });
  assert.equal(workflow.env.APPROVED_SHA, '${{ github.sha }}');
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job.env?.APPROVED_SHA, undefined);
    const checkout = job.steps.find(entry => entry.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with.ref, '${{ github.sha }}');
  }
});

test('the build gate stops when main moves before the build', async t => {
  const gate = 'Confirm the dispatched commit is the current main tip';
  const current = await runGate(t, 'build', gate, [approved]);
  assert.equal(current.status, 0, current.stderr);
  assert.match(current.stdout, new RegExp('Approved dispatch commit: ' + approved));
  const moved = await runGate(t, 'build', gate, [newMain]);
  assert.equal(moved.status, 1);
  assert.match(moved.stdout, /main changed since dispatch/);
});

test('publish requires a successful push CI for the dispatch SHA, even if a newer SHA passed', async t => {
  const gate = "Recheck the build's successful main push CI";
  const current = await runGate(t, 'publish', gate, [], approved);
  assert.equal(current.status, 0, current.stderr);
  const newer = await runGate(t, 'publish', gate, [], newMain);
  assert.equal(newer.status, 1);
});

test('publish never creates a tag for a newer main and never publishes a stale draft', async t => {
  const gate = 'Upload to a draft and publish the approved SHA';
  const movedBeforeDraft = await runGate(t, 'publish', gate, [newMain]);
  assert.equal(movedBeforeDraft.status, 1);
  assert.match(movedBeforeDraft.stdout, /main changed since dispatch/);
  assert.equal(movedBeforeDraft.requests, '');

  const movedDuringDraft = await runGate(t, 'publish', gate, [approved, newMain]);
  assert.equal(movedDuringDraft.status, 1);
  assert.match(movedDuringDraft.stdout, /main changed since dispatch/);
  assert.match(movedDuringDraft.requests, new RegExp('sha=' + approved));
  assert.doesNotMatch(movedDuringDraft.requests, /--method PATCH/);
  assert.ok(!movedDuringDraft.requests.includes(newMain));

  const current = await runGate(t, 'publish', gate, [approved, approved]);
  assert.equal(current.status, 0, current.stderr);
  assert.match(current.requests, new RegExp('release create lateed-static-5-' + approved));
  assert.match(current.requests, /--method PATCH .*draft=false/);
});
