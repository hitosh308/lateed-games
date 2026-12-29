import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import layout from './release-layout.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const repository = 'hitosh308/lateed-games';
const origin = 'https://github.com/' + repository + '.git';
const commit = /^[0-9a-f]{40}$/;
const runUrl = /^https:\/\/github\.com\/hitosh308\/lateed-games\/actions\/runs\/[0-9]+$/;
const staticName = new RegExp('^' + layout.name + '$');
const directories = Object.keys(layout.directories);
const executableExtension = new RegExp('\\.(?:' + layout.executableExtensions + ')(?:\\.|$)', 'i');

function run(command, args, cwd = root) {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

export function successfulMainRun(runs, sha) {
  return runs.find(run => run.headSha === sha && run.event === 'push' && run.headBranch === 'main'
    && run.status === 'completed' && run.conclusion === 'success' && runUrl.test(run.url));
}

async function listStaticFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!prefix && entry.name === '.gitkeep' && entry.isFile()) continue;
    const path = prefix + entry.name;
    if (!staticName.test(entry.name)) throw new Error('Unexpected static path: ' + path);
    const root = path.split('/')[0];
    if (entry.isDirectory() && directories.includes(root)) {
      const children = await listStaticFiles(join(directory, entry.name), path + '/');
      if (!children.length) throw new Error('Empty static directory: ' + path);
      files.push(...children);
    } else if (entry.isFile() && (prefix
      ? !executableExtension.test(entry.name) && new RegExp('\\.(?:' + layout.directories[root] + ')$', 'i').test(entry.name)
      : layout.files.includes(path))) {
      files.push(path);
    } else {
      throw new Error('Unexpected static file: ' + path);
    }
  }
  return files;
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function stageStatic(dist, destination, sha, run) {
  if (!commit.test(sha) || !successfulMainRun([run], sha)) {
    throw new Error('Expected a successful main push CI for the approved SHA.');
  }
  dist = resolve(dist);
  if (!(await lstat(dist)).isDirectory()) throw new Error('Expected a real Astro build directory.');
  const files = (await listStaticFiles(dist)).sort();
  for (const file of layout.files) {
    if (!files.includes(file)) throw new Error('Required release file missing: ' + file);
  }
  for (const directory of directories) {
    if (!files.some(file => file.startsWith(directory + '/'))) {
      throw new Error('Required release directory missing: ' + directory);
    }
  }
  if (await readFile(join(dist, 'robots.txt'), 'utf8') !== layout.robots) {
    throw new Error('Expected release robots.txt. Preview cannot be staged.');
  }

  await mkdir(destination);
  try {
    const staged = join(destination, 'static');
    await cp(dist, staged, { recursive: true, filter: path => path !== join(dist, '.gitkeep') });
    const hashes = [];
    for (const file of files) hashes.push(await sha256File(join(staged, file)) + '  ' + file);
    const manifest = hashes.join('\n') + '\n';
    await writeFile(join(destination, 'SHA256SUMS'), manifest);
    await writeFile(join(destination, 'release.json'), JSON.stringify({
      mode: 'release',
      sha,
      ci: run.url,
      manifestSha256: createHash('sha256').update(manifest).digest('hex'),
    }, null, 2) + '\n');
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

export async function buildStatic(checkout, destination, sha, runResult) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, SITE_BUILD_MODE: 'release' };
  delete env.SITE_BUILD_DATE;
  execFileSync('npm', ['run', 'build'], { cwd: checkout, env, stdio: 'inherit' });
  await stageStatic(join(checkout, 'dist'), destination, sha, runResult);
}

async function main() {
  const [approval, sha, output, option] = process.argv.slice(2);
  if (approval !== '--approved-sha' || !commit.test(sha ?? '') || !output
    || (option !== undefined && option !== '--cms-only') || process.argv.length > 6) {
    throw new Error('Usage: node cms-production/build-release.mjs --approved-sha FULL_SHA NEW_DIRECTORY [--cms-only]');
  }

  const mainSha = run('git', ['ls-remote', '--exit-code', origin, 'refs/heads/main']).split('\t')[0];
  if (!commit.test(mainSha)) throw new Error('Cannot resolve GitHub main.');
  run('git', ['fetch', '--no-tags', origin, mainSha]);
  run('git', ['merge-base', '--is-ancestor', sha, mainSha]);
  if (run('git', ['rev-parse', sha + '^{commit}']) !== sha) throw new Error('Expected a full commit SHA.');
  const runs = JSON.parse(run('gh', ['run', 'list', '--repo', repository, '--workflow', 'ci.yml',
    '--event', 'push', '--branch', 'main', '--commit', sha, '--limit', '30',
    '--json', 'headSha,event,headBranch,status,conclusion,url']));
  const runResult = successfulMainRun(runs, sha);
  if (!runResult) throw new Error('No successful main push CI for the approved SHA.');

  const destination = resolve(output);
  await mkdir(destination);
  try {
    const work = await mkdtemp(join(destination, '.source-'));
    const checkout = join(work, 'source');
    await mkdir(checkout);
    const archive = join(work, 'source.tar');
    run('git', ['archive', '--output=' + archive, sha]);
    run('tar', ['-xf', archive, '-C', checkout]);
    execFileSync('npm', ['ci'], { cwd: checkout, stdio: 'inherit' });
    if (option === '--cms-only') {
      execFileSync('npm', ['ci', '--prefix', 'cms-prototype'], { cwd: checkout, stdio: 'inherit' });
      const { archiveCms } = await import(pathToFileURL(join(checkout, 'cms-production/package.mjs')).href);
      await archiveCms(join(destination, 'cms.zip'), sha);
    } else {
      await buildStatic(checkout, join(destination, 'site'), sha, runResult);
    }
    await rm(work, { recursive: true });
  } catch (error) {
    await rm(destination, { recursive: true });
    throw error;
  }
  console.log('Prepared ' + destination + ' from ' + sha + '\n' + runResult.url);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
