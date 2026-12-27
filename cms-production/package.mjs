import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const decapIntegrity = '4dee00f3b9dac859ad589cdfe7a821eb38e7f6dc8ffd0da7b21e6a0ef248b4d8';
const localAuth = 'storageKey="decap-cms-user";retrieve(){const e=window.localStorage.getItem(this.storageKey);return e&&JSON.parse(e)}store(e){window.localStorage.setItem(this.storageKey,JSON.stringify(e))}logout(){window.localStorage.removeItem(this.storageKey)}';
const memoryAuth = 'user=null;retrieve(){return this.user}store(user){this.user=user}logout(){this.user=null}';
const handshake = 'r.data==="authorizing:"+e.provider&&r.origin===this.base_origin';
const reply = 'if(r.origin===this.base_origin){if(0===r.data.indexOf("authorization:"';

export async function stageCms(destination) {
  const vendor = join(root, 'cms-prototype/node_modules/decap-cms/dist');
  const bundle = await readFile(join(vendor, 'decap-cms.js'));
  const source = bundle.toString('utf8');
  if (
    createHash('sha256').update(bundle).digest('hex') !== decapIntegrity
    || [localAuth, handshake, reply].some(fragment => source.split(fragment).length !== 2)
  ) {
    throw new Error('Expected the reviewed Decap 3.20.0 distribution and authentication code.');
  }

  const web = join(destination, 'webroot');
  const admin = join(web, 'admin');
  const oauth = join(web, 'cms-oauth');
  const privateDir = join(destination, 'lateed-games-private');
  const outputVendor = join(admin, 'vendor');
  const sources = join(root, 'cms-production');
  await mkdir(destination);
  await mkdir(outputVendor, { recursive: true });
  await mkdir(oauth);
  await mkdir(privateDir, { mode: 0o700 });
  await mkdir(join(privateDir, 'sessions'), { mode: 0o700 });

  for (const file of ['.htaccess', 'index.html', 'config.yml', 'status.js']) {
    await copyFile(join(sources, 'admin', file), join(admin, file));
  }
  // Keep auth in memory and accept messages from the popup opened for this login.
  const productionBundle = source.replace(localAuth, memoryAuth)
    .replace(handshake, 'r.source===this.authWindow&&' + handshake)
    .replace(reply, 'if(r.source===this.authWindow&&typeof r.data==="string"&&' + reply.slice(3));
  await writeFile(join(outputVendor, 'decap-cms.js'), productionBundle);
  for (const file of await readdir(vendor)) {
    if (/^(?:\d+\.decap-cms\.js(?:\.LICENSE\.txt)?|decap-cms\.js\.LICENSE\.txt|[a-f0-9]+\.wasm)$/.test(file)) {
      await copyFile(join(vendor, file), join(outputVendor, file));
    }
  }
  await copyFile(join(root, 'cms-prototype/device-validation/decap-LICENSE.txt'), join(outputVendor, 'decap-LICENSE.txt'));

  await copyFile(join(sources, 'oauth/.htaccess'), join(oauth, '.htaccess'));
  for (const file of ['auth.php', 'callback.php']) {
    await copyFile(join(sources, 'oauth/entry.php'), join(oauth, file));
  }
  for (const file of ['http.php', 'github.php', 'oauth.example.json']) {
    await copyFile(join(sources, 'oauth', file), join(privateDir, file));
  }
  await copyFile(join(root, 'cms-prototype/oauth/broker.php'), join(privateDir, 'broker.php'));
  await chmod(join(privateDir, 'oauth.example.json'), 0o600);
  await mkdir(join(destination, 'docs'));
  for (const file of ['WEB-010A-owner.md', 'WEB-010A-acceptance.md']) {
    await copyFile(join(root, 'docs/cms-production', file), join(destination, 'docs', file));
  }
}

export async function archiveCms(destination, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('A full source SHA is required.');
  const scratch = await mkdtemp(join(dirname(destination), '.web-010a-'));
  const folder = 'WEB-010A-CMS';
  try {
    await stageCms(join(scratch, folder));
    await writeFile(join(scratch, folder, 'source-sha.txt'), sha + '\n');
    const archive = join(scratch, 'cms.zip');
    execFileSync('zip', ['-q', '-r', archive, folder], { cwd: scratch });
    await copyFile(archive, destination, constants.COPYFILE_EXCL);
  } finally {
    await rm(scratch, { recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [output] = process.argv.slice(2);
  if (process.argv.length !== 3 || !output?.endsWith('.zip')) {
    throw new Error('Usage: node cms-production/package.mjs NEW_REVIEW_ARCHIVE.zip');
  }
  const changes = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });
  if (changes) throw new Error('Build the review package from a clean checkout.');
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  await archiveCms(resolve(output), sha);
  console.log(resolve(output));
}
