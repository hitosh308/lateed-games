import { chmod, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

const [origin, repository, serverPrivatePath] = process.argv.slice(2);
if (
  process.argv.length !== 5
  || !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin)
  || /^https:\/\/(?:[a-z0-9-]+\.)*lateed-games\.com$/.test(origin)
  || !/^[A-Za-z0-9-]+\/lateed-cms-web003b-test$/.test(repository)
  || !/^\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(serverPrivatePath)
  || posix.normalize(serverPrivatePath) !== serverPrivatePath
  || posix.basename(serverPrivatePath) !== 'web003b-private'
) {
  throw new Error('Usage: node configure.mjs https://TEST-HOST OWNER/lateed-cms-web003b-test /absolute/path/web003b-private');
}

const templates = new URL('./templates/', import.meta.url);
const publicSite = origin + '/published/';
const host = new URL(origin).hostname;
const output = 'deployment';
const web = join(output, 'webroot');
const admin = join(web, 'admin');
const oauth = join(web, 'cms-oauth');
const privateDir = join(output, 'web003b-private');
const collections = await readFile(new URL('collections.yml', templates), 'utf8');
if (!collections.startsWith('publish_mode: editorial_workflow\n')) {
  throw new Error('Missing Decap workflow and fixture collections.');
}
const bootstrap = await readFile(new URL('bootstrap.php', templates), 'utf8');

await mkdir(output);
await cp(new URL('webroot/', templates), web, { recursive: true });
await cp(new URL('private/', templates), privateDir, { recursive: true });
await chmod(privateDir, 0o700);
await mkdir(join(privateDir, 'sessions'), { mode: 0o700 });
await mkdir(oauth);
await writeFile(join(oauth, '.htaccess'), 'Options -Indexes\n');
await writeFile(join(privateDir, 'oauth.json'), JSON.stringify({
  auth_mode: 'github_app_owner',
  origin,
  repository,
  owner_id: 0,
  installation_id: 0,
  repository_id: 0,
  client_id: '',
  client_secret: '',
}, null, 2) + '\n', { mode: 0o600 });

for (const route of ['auth', 'callback']) {
  await writeFile(join(oauth, route + '.php'), bootstrap
    .replace('__PRIVATE_DIRECTORY__', serverPrivatePath)
    .replace('__PRIVATE_ENTRY__', route + '.php'));
}
await writeFile(join(admin, 'config.yml'), `backend:
  name: github
  repo: ${JSON.stringify(repository)}
  branch: main
  base_url: ${JSON.stringify(origin + '/cms-oauth')}
  auth_endpoint: auth.php
  site_domain: ${JSON.stringify(host)}
  auth_scope: public_repo
  open_authoring: false
  use_graphql: false

locale: ja
site_url: ${JSON.stringify(publicSite)}
display_url: ${JSON.stringify(publicSite)}
${collections}`);
await writeFile(join(admin, 'index.html'), `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: https://api.github.com https://raw.githubusercontent.com; img-src 'self' data: blob: https://raw.githubusercontent.com https://avatars.githubusercontent.com; font-src 'self' data:; frame-src 'self' blob:; base-uri 'none'; form-action 'none'">
  <link rel="icon" href="data:,">
  <link rel="cms-config-url" type="text/yaml" href="./config.yml">
  <title>LATEED GAMES | 一時検証用 CMS</title>
  <script src="./vendor/decap-cms.js" defer></script>
</head>
<body>
  <noscript>CMS を使うには JavaScript を有効にしてください。</noscript>
</body>
</html>
`);
console.log('Configure credentials only in deployment/web003b-private/oauth.json.');
console.log('Callback URL: ' + origin + '/cms-oauth/callback.php');
