import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const repository = '/repos/hitosh308/lateed-games';
export const rawPrefix = '/hitosh308/lateed-games/refs/heads/main/';
const base = '0'.repeat(40);

type File = { path: string; sha: string; type: 'blob' };
type TreeChange = Omit<File, 'sha'> & { sha: string | null };
type Pull = {
  number: number;
  state: 'open';
  title: string;
  head: { ref: string; sha: string; repo: { fork: false } };
  base: { ref: string; sha: string };
  labels: { name: string }[];
  updated_at: string;
};

export async function mockGitHub() {
  // Include root blobs because Decap asks for main: when no media folder is configured.
  const paths = execFileSync('git', ['ls-files', '-z'], { cwd: new URL('../../', import.meta.url), encoding: 'utf8' })
    .split('\0').filter(path => path && (!path.includes('/') || path.startsWith('src/content/')));

  const blobs = new Map<string, string>();
  function blob(content: string) {
    const sha = createHash('sha1').update(content).digest('hex');
    blobs.set(sha, content);
    return sha;
  }
  const main: File[] = [];
  for (const path of paths) {
    const content = await readFile(new URL('../../' + path, import.meta.url));
    main.push({ path, type: 'blob', sha: blob(content.toString('base64')) });
  }

  const branches = new Map<string, string>([['main', base]]);
  const trees = new Map<string, File[]>();
  const commits = new Map<string, File[]>([[base, main]]);
  const pulls: Pull[] = [];
  const apiCalls: string[] = [];
  const writes: string[] = [];
  const nextId = (records: Map<string, unknown>) => records.size.toString(16).padStart(40, '1');

  function raw(path: string, ref = base) {
    const file = commits.get(ref)?.find(file => file.path === path);
    return file && Buffer.from(blobs.get(file.sha)!, 'base64').toString('utf8');
  }

  function read(url: URL) {
    const path = decodeURIComponent(url.pathname);
    if (path === '/user') return { id: 42, type: 'User', login: 'hitosh308', name: 'Mock Owner' };
    if (path === repository) return { owner: { id: 42, type: 'User', login: 'hitosh308' }, permissions: { push: true } };
    const route = path.slice(repository.length);
    if (route === '/pulls') {
      const head = url.searchParams.get('head');
      return pulls.filter(pull => !head || head === 'hitosh308:' + pull.head.ref);
    }
    if (route === '/commits') return [{ commit: { author: { name: 'Mock Owner' } } }];
    if (route.startsWith('/branches/')) {
      const name = route.slice('/branches/'.length);
      const sha = branches.get(name);
      return sha && { name, commit: { sha } };
    }
    if (route.startsWith('/git/blobs/')) {
      const content = blobs.get(route.slice('/git/blobs/'.length));
      return content !== undefined ? { content, encoding: 'base64' } : undefined;
    }
    if (route.startsWith('/git/trees/')) {
      const [branch, folder] = route.slice('/git/trees/'.length).split(':');
      const sha = branches.get(branch) ?? branch;
      const prefix = folder ? folder + '/' : '';
      const files = commits.get(sha)?.filter(file => file.path.startsWith(prefix));
      return files && { tree: files.map(file => ({ ...file, path: file.path.slice(prefix.length) })) };
    }
    if (route.startsWith('/compare/main...')) {
      const target = route.slice('/compare/main...'.length).replace(/^hitosh308:/, '');
      const sha = branches.get(target) ?? target;
      const files = commits.get(sha);
      return files && {
        files: files.filter(file => main.find(original => original.path === file.path)?.sha !== file.sha)
          .map(file => ({ filename: file.path, sha: file.sha, patch: file.path.endsWith('.png') ? undefined : 'fixture diff',
            status: main.some(original => original.path === file.path) ? 'modified' : 'added' })),
        base_commit: { sha: base },
        commits: [{ sha, parents: [{ sha: base }] }],
      };
    }
  }

  function write(method: string, url: URL, input: string) {
    const route = decodeURIComponent(url.pathname).slice(repository.length);
    const body = JSON.parse(input);
    if (method === 'POST' && route === '/git/blobs' && body.encoding === 'base64') {
      return { sha: blob(body.content) };
    }
    if (method === 'POST' && route === '/git/trees' && commits.has(body.base_tree)) {
      const sha = nextId(trees);
      const changes: TreeChange[] = body.tree;
      const written = changes.filter((file): file is File => file.sha !== null);
      if (written.some(file => !blobs.has(file.sha))) return;
      const untouched = commits.get(body.base_tree)!.filter(file => !changes.some(change => change.path === file.path));
      trees.set(sha, [...untouched, ...written]);
      return { sha };
    }
    if (method === 'POST' && route === '/git/commits' && trees.has(body.tree)) {
      const sha = nextId(commits);
      commits.set(sha, trees.get(body.tree)!);
      return { sha };
    }
    if (method === 'POST' && route === '/git/refs' && body.ref.startsWith('refs/heads/cms/') && commits.has(body.sha)) {
      const ref = body.ref.slice('refs/heads/'.length);
      if (branches.has(ref)) return { errorStatus: 422, message: 'Reference already exists' };
      branches.set(ref, body.sha);
      return { ref: body.ref, object: { sha: body.sha } };
    }
    if (method === 'PATCH' && route.startsWith('/git/refs/heads/cms/') && commits.has(body.sha)) {
      const ref = route.slice('/git/refs/heads/'.length);
      const pull = pulls.find(pull => pull.head.ref === ref);
      if (!pull) return;
      branches.set(ref, body.sha);
      pull.head.sha = body.sha;
      return { ref: 'refs/heads/' + ref, object: { sha: body.sha } };
    }
    if (method === 'POST' && route === '/pulls' && body.base === 'main' && body.head.startsWith('hitosh308:cms/')) {
      const ref = body.head.slice('hitosh308:'.length);
      const sha = branches.get(ref);
      if (!sha) return;
      const pull: Pull = {
        number: pulls.length + 1, state: 'open', title: body.title,
        head: { ref, sha, repo: { fork: false } }, base: { ref: 'main', sha: base },
        labels: [], updated_at: new Date().toISOString(),
      };
      pulls.push(pull);
      return pull;
    }
    const labelPath = /^\/issues\/(\d+)\/labels$/.exec(route);
    if (method === 'PUT' && labelPath) {
      const pull = pulls.find(pull => pull.number === Number(labelPath[1]));
      if (!pull) return;
      pull.labels = body.labels.map((name: string) => ({ name }));
      return pull.labels;
    }
  }

  return {
    seedMain(path: string, raw: string) {
      if (pulls.length || main.some(file => file.path === path)) throw new Error('Expected a new fixture path before saving');
      main.push({ path, type: 'blob', sha: blob(Buffer.from(raw).toString('base64')) });
    },
    addFileToDraft(pull: Pull, path: string, content: Buffer) {
      const sha = nextId(commits);
      commits.set(sha, [...commits.get(pull.head.sha)!, { path, type: 'blob', sha: blob(content.toString('base64')) }]);
      branches.set(pull.head.ref, sha);
      pull.head.sha = sha;
    },
    authorizedUrl: undefined as URL | undefined, apiCalls, writes, pulls, raw,
    files(ref: string) {
      const files = commits.get(ref);
      if (!files) return;
      const oldFiles = new Map(main.map(file => [file.path, file.sha]));
      const newFiles = new Map(files.map(file => [file.path, file.sha]));
      return [...new Set([...oldFiles.keys(), ...newFiles.keys()])]
        .filter(path => oldFiles.get(path) !== newFiles.get(path)).sort();
    },
    read,
    write,
  };
}
