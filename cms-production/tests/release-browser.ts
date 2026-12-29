import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildStatic } from '../build-release.mjs';
import { fixtureRepository, signedPublication } from './signed-publication.mjs';

const exec = promisify(execFile);
const deploy = fileURLToPath(new URL('../deploy-static.sh', import.meta.url));
const poll = fileURLToPath(new URL('./release-pull-fixture.php', import.meta.url));

export async function isolatedRelease(home: string) {
  const releases = join(home, 'lateed-games-releases');
  const web = join(home, 'www/lateed-games');
  await mkdir(releases, { mode: 0o700, recursive: true });
  await mkdir(join(web, 'admin'), { recursive: true });
  const admin = join(web, 'admin/index.html');
  await writeFile(admin, 'CMS outside the deployment scope');
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  await writeFile(join(home, 'fixture-public.pem'), keys.publicKey.export({ type: 'spki', format: 'pem' }));
  const run = (command: string, args: string[]) => exec(command, args, { env: { ...process.env, HOME: home } });
  const control = (operation: string) => run('sh', [deploy, operation]);
  await control('--pull-resume');
  return {
    web, control,
    metadata: async () => JSON.parse(await readFile(join(web, 'release.json'), 'utf8')),
    history: () => readFile(join(releases, '.deploy-history'), 'utf8'),
    admin: () => readFile(admin, 'utf8'),
    async publish(checkout: string, sha: string, sequence: number) {
      const site = join(home, 'build-' + sequence, 'site');
      await mkdir(dirname(site));
      await buildStatic(checkout, site, sha, {
        url: `${fixtureRepository}/actions/runs/${sequence}`,
        headSha: sha, event: 'push', headBranch: 'main', status: 'completed', conclusion: 'success',
      });
      const publication = await signedPublication(site, dirname(site), sha, sequence, key);
      await writeFile(join(home, 'remote.json'), JSON.stringify(publication));
      await run('php', [poll]);
    },
  };
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8',
};

// Serve deployed bytes from the loopback HTTPS fixture, including the ranges requested by native media playback.
export async function serveRelease(web: string, url: string, request: IncomingMessage, response: ServerResponse) {
  if (!/^\/(?:[\w.-]+\/)*[\w.-]*$/.test(url) || url.split('/').some(part => part === '.' || part === '..')) {
    response.writeHead(404).end();
    return;
  }
  const file = join(web, url.endsWith('/') ? url + 'index.html' : url);
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  const headers = {
    'Content-Type': types[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
  };
  const range = request.headers.range;
  let start = 0;
  let end = info.size - 1;
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (match) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    }
    if (!match || start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
      return;
    }
    response.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${info.size}` });
  } else response.writeHead(200, { ...headers, 'Content-Length': info.size });
  if (request.method === 'HEAD') response.end();
  else {
    const stream = createReadStream(file, { start, end });
    response.once('close', () => stream.destroy());
    stream.on('error', () => response.destroy()).pipe(response);
  }
}
