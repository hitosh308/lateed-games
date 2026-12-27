import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = dirname(fileURLToPath(import.meta.url));
const root = resolve(source, '../..');
const [zipArgument] = process.argv.slice(2);
if (process.argv.length !== 3 || !zipArgument.endsWith('.zip')) {
  throw new Error('Usage: node cms-prototype/device-validation/package.mjs NEW_ARCHIVE.zip');
}
const destination = resolve(zipArgument);
if (await stat(destination, { throwIfNoEntry: false })) {
  throw new Error('Choose a new archive filename.');
}
const decap = join(root, 'cms-prototype/node_modules/decap-cms/dist');
const bundle = await readFile(join(decap, 'decap-cms.js'));
if (createHash('sha256').update(bundle).digest('hex') !== '4dee00f3b9dac859ad589cdfe7a821eb38e7f6dc8ffd0da7b21e6a0ef248b4d8') {
  throw new Error('The Decap bundle differs from the reviewed decap-cms@3.20.0 distribution. Run npm ci in cms-prototype.');
}

const temporary = await mkdtemp(join(dirname(destination), '.web-003b-02b-'));
const archiveRoot = 'WEB-003B-02B';
const staging = join(temporary, archiveRoot);
async function copy(from, to) {
  await mkdir(dirname(join(staging, to)), { recursive: true });
  await cp(from, join(staging, to), { recursive: true });
}

try {
  const admin = 'templates/webroot/admin';
  const vendor = join(admin, 'vendor');
  for (const file of await readdir(decap)) {
    if (/^(?:\d+\.)?decap-cms\.js(?:\.LICENSE\.txt)?$|^[a-f0-9]+\.wasm$/.test(file)) {
      await copy(join(decap, file), join(vendor, file));
    }
  }
  await copy(join(source, 'decap-LICENSE.txt'), join(vendor, 'decap-LICENSE.txt'));
  await copy(join(source, 'admin.htaccess'), join(admin, '.htaccess'));
  const prototypeConfig = await readFile(join(root, 'cms-prototype/admin/config.yml'), 'utf8');
  const workflowStart = prototypeConfig.indexOf('\npublish_mode: editorial_workflow\n');
  if (workflowStart < 0) throw new Error('Missing Decap workflow and fixture collections.');
  await writeFile(join(staging, 'templates/collections.yml'), prototypeConfig.slice(workflowStart + 1));
  await copy(join(source, 'bootstrap.php'), 'templates/bootstrap.php');
  for (const file of ['auth.php', 'callback.php', 'http.php', 'broker.php']) {
    await copy(join(root, 'cms-prototype/oauth', file), join('templates/private', file));
  }

  const fixture = 'fixture-repository';
  await copy(join(root, 'cms-prototype/content'), join(fixture, 'cms-prototype/content'));
  await copy(join(source, 'fixture-ci.yml'), join(fixture, '.github/workflows/cms-acceptance.yml'));
  await writeFile(join(staging, fixture, 'fixture-check.txt'), 'pass\n');
  // Small, opaque PNG used only for the acceptance upload.
  await writeFile(join(staging, 'cms-acceptance-cover.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNwnbgUiBggFAAoAgXteobjEwAAAABJRU5ErkJggg==',
    'base64',
  ));

  for (const file of ['configure.mjs', 'build-release.mjs']) {
    await copy(join(source, file), file);
  }
  for (const file of ['WEB-003B-02B-owner.md', 'WEB-003B-02B-acceptance.md']) {
    await copy(join(root, 'docs/cms-prototype', file), file);
  }
  const built = join(temporary, basename(destination));
  execFileSync('zip', ['-q', '-r', built, archiveRoot], { cwd: temporary });
  await cp(built, destination, { force: false, errorOnExist: true });
} finally {
  await rm(temporary, { recursive: true });
}
console.log(destination);
