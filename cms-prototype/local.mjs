import { execFileSync } from 'node:child_process';
import { access, cp, mkdir, mkdtemp } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import decap from '@decap/cli/dev';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = join(root, 'dist');
const host = '127.0.0.1';
const port = Number(process.env.CMS_PROTOTYPE_PORT ?? 4323);
const sandboxParent = resolve(process.env.CMS_PROTOTYPE_SANDBOX_PARENT ?? join(root, 'cms-prototype/.local'));
const content = 'cms-prototype/content';
const media = 'public/admin/prototype-media';

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('CMS_PROTOTYPE_PORT must be a TCP port number, or 0 for a free port.');
}
try {
  await access(join(site, 'admin/index.html'));
} catch (error) {
  throw new Error('Run npm run build from the repository root before starting the CMS.', { cause: error });
}

await mkdir(sandboxParent, { recursive: true });
const sandbox = await mkdtemp(join(sandboxParent, 'repo-'));
await mkdir(dirname(join(sandbox, content)), { recursive: true });
await cp(join(root, content), join(sandbox, content), { recursive: true });
await mkdir(join(sandbox, media), { recursive: true });

function git(...args) {
  execFileSync('git', args, { cwd: sandbox, stdio: ['ignore', 'ignore', 'inherit'] });
}

git('init', '--initial-branch=main', '--template=');
git('config', 'user.name', 'CMS Prototype');
git('config', 'user.email', 'cms-prototype@example.invalid');
git('config', 'commit.gpgSign', 'false');
git('add', '--', content);
git('commit', '-qm', 'Seed CMS prototype fixtures');

process.env.GIT_REPO_DIRECTORY = sandbox;
process.env.BIND_HOST = host;
delete process.env.ORIGIN; // Use Decap's loopback default in addition to the exact check below.

const app = express();
app.disable('x-powered-by');
app.use((request, response, next) => {
  const address = `${host}:${request.socket.localPort}`;
  if (request.headers.host !== address) {
    return response.sendStatus(403);
  }
  if (request.path === '/api/v1' && request.headers.origin !== `http://${address}`) {
    return response.sendStatus(403);
  }
  next();
});

await decap.registerLocalGit(app, { logLevel: 'warn' });

app.use('/admin/vendor', express.static(join(root, 'cms-prototype/node_modules/decap-cms/dist')));
app.use('/admin/prototype-media', express.static(join(sandbox, media)));
app.use(express.static(site, { setHeaders: (response, filename) => {
  if (filename.startsWith(join(site, 'admin/'))) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
  }
} }));

const server = app.listen(port, host, () => {
  console.log(`CMS http://${host}:${server.address().port}/admin/`);
  console.log(`Sandbox ${sandbox}`);
});
