import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const repository = 'hitosh308/lateed-games';
const origin = 'https://github.com/' + repository + '.git';
const staticRootFiles = ['index.html', '404.html'];
const staticRootDirectories = ['_astro', 'ja', 'en'];
const asset = /\.(?:html|css|js|mjs|json|txt|xml|svg|ico|png|jpe?g|webp|avif|gif|woff2?)$/i;

function run(command, args, cwd) {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

export function successfulMainRun(runs, sha) {
  return runs.find(run => run.headSha === sha && run.event === 'push' && run.headBranch === 'main'
    && run.status === 'completed' && run.conclusion === 'success');
}

async function listStaticFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!prefix && entry.name === '.gitkeep' && entry.isFile()) continue;
    const path = prefix + entry.name;
    if (!/^[\w.-]+$/.test(entry.name) || entry.name.startsWith('.')) {
      throw new Error('Unexpected static path: ' + path);
    }
    if (entry.isDirectory()) {
      const children = await listStaticFiles(join(directory, entry.name), path + '/');
      if (!children.length) throw new Error('Empty static directory: ' + path);
      files.push(...children);
    } else if (entry.isFile() && asset.test(entry.name)) {
      files.push(path);
    } else {
      throw new Error('Unexpected static file: ' + path);
    }
  }
  return files;
}

export async function stageStatic(dist, destination, sha, run) {
  const housekeeping = join(dist, '.gitkeep');
  const roots = (await readdir(dist)).filter(name => name !== '.gitkeep').sort();
  if (roots.join(',') !== [...staticRootFiles, ...staticRootDirectories].sort().join(',')) {
    throw new Error('Unexpected Astro build roots: ' + roots.join(', '));
  }

  const files = (await listStaticFiles(dist)).sort();
  for (const file of staticRootFiles) {
    if (!files.includes(file)) throw new Error('Missing static file: ' + file);
  }
  for (const directory of staticRootDirectories) {
    if (!files.some(file => file.startsWith(directory + '/'))) {
      throw new Error('Missing static directory: ' + directory);
    }
  }
  const hashes = await Promise.all(files.map(async file =>
    createHash('sha256').update(await readFile(join(dist, file))).digest('hex') + '  ' + file
  ));
  const manifest = hashes.join('\n') + '\n';
  await mkdir(destination);
  await cp(dist, join(destination, 'static'), { recursive: true, filter: path => path !== housekeeping });
  await writeFile(join(destination, 'SHA256SUMS'), manifest);
  await writeFile(join(destination, 'release.json'), JSON.stringify({
    sha,
    ci: run.url,
    manifestSha256: createHash('sha256').update(manifest).digest('hex'),
  }, null, 2) + '\n');
}

async function main() {
  const [approval, sha, output, option] = process.argv.slice(2);
  if (approval !== '--approved-sha' || !/^[0-9a-f]{40}$/.test(sha ?? '') || !output
    || (option !== undefined && option !== '--with-cms') || process.argv.length > 6) {
    throw new Error('Usage: node cms-production/build-release.mjs --approved-sha FULL_SHA NEW_DIRECTORY [--with-cms]');
  }

  const destination = resolve(output);
  const mainSha = run('git', ['ls-remote', '--exit-code', origin, 'refs/heads/main'], root).split('\t')[0];
  run('git', ['fetch', '--no-tags', origin, mainSha], root);
  run('git', ['merge-base', '--is-ancestor', sha, mainSha], root);
  if (run('git', ['rev-parse', sha + '^{commit}'], root) !== sha) {
    throw new Error('Expected a full commit SHA.');
  }
  const runs = JSON.parse(run('gh', ['run', 'list', '--repo', repository, '--workflow', 'ci.yml',
    '--event', 'push', '--branch', 'main', '--commit', sha, '--limit', '30',
    '--json', 'headSha,event,headBranch,status,conclusion,url'], root));
  const runResult = successfulMainRun(runs, sha);
  if (!runResult) throw new Error('No successful main push CI for the approved SHA.');

  await mkdir(destination);
  try {
    const work = await mkdtemp(join(destination, '.source-'));
    try {
      const checkout = join(work, 'source');
      await mkdir(checkout);
      const archive = join(work, 'source.tar');
      run('git', ['archive', '--output=' + archive, sha], root);
      run('tar', ['-xf', archive, '-C', checkout], root);
      execFileSync('npm', ['ci'], { cwd: checkout, stdio: 'inherit' });
      execFileSync('npm', ['run', 'build'], { cwd: checkout, stdio: 'inherit' });
      await stageStatic(join(checkout, 'dist'), join(destination, 'site'), sha, runResult);
      if (option === '--with-cms') {
        execFileSync('npm', ['ci', '--prefix', 'cms-prototype'], { cwd: checkout, stdio: 'inherit' });
        const { archiveCms } = await import(pathToFileURL(join(checkout, 'cms-production/package.mjs')).href);
        await archiveCms(join(destination, 'cms.zip'), sha);
      }
    } finally {
      await rm(work, { recursive: true });
    }
  } catch (error) {
    await rm(destination, { recursive: true });
    throw error;
  }
  console.log('Prepared ' + destination + ' from ' + sha + '\n' + runResult.url);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
