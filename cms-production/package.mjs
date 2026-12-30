import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { parse, stringify } from 'yaml';

const root = fileURLToPath(new URL('../', import.meta.url));
const decapIntegrity = '4dee00f3b9dac859ad589cdfe7a821eb38e7f6dc8ffd0da7b21e6a0ef248b4d8';
const localAuth = 'storageKey="decap-cms-user";retrieve(){const e=window.localStorage.getItem(this.storageKey);return e&&JSON.parse(e)}store(e){window.localStorage.setItem(this.storageKey,JSON.stringify(e))}logout(){window.localStorage.removeItem(this.storageKey)}';
const memoryAuth = 'user=null;retrieve(){return this.user}store(user){this.user=user;window.LateedCmsEditor.setMediaSession(user)}logout(){this.user=null;window.LateedCmsEditor.setMediaSession(null)}';
const handshakeStart = 'handshakeCallback(e,t){const n=';
const handshake = 'r.data==="authorizing:"+e.provider&&r.origin===this.base_origin';
const acknowledgeOnce = 'return window.removeEventListener("message",n,!1),window.addEventListener("message",this.authorizeCallback(e,t),!1),this.authWindow.postMessage(r.data,r.origin)';
// A retry may follow a lost echo. Keep answering until the single result listener completes.
const acknowledgeRetries = `{
  if(!receive){
    receive=this.authorizeCallback(e,(...args)=>{
      window.removeEventListener("message",n,false);
      t(...args);
    });
    window.addEventListener("message",receive,false);
  }
  // Use the CMS realm's native method so the reply carries the CMS as its source.
  return window.postMessage.call(this.authWindow,r.data,r.origin);
}`;
const reply = 'if(r.origin===this.base_origin){if(0===r.data.indexOf("authorization:"';

const localeSerialization = 'raw:c.get("data")?r(c):""';
const omitEmptyLocale = 'raw:c.get("data")&&!c.getIn(["data","__lateedOmitLocale"])?r(c):""';
const localeFallback = 'let i=r.find(e=>e.locale===n);i||(i=r[0],console.warn';
const singleLanguagePost = `let i=r.find(e=>e.locale===n);
if(e.get("name")==="posts"){
  const english=r.find(entry=>entry.locale==="en");
  if(!i?.value.raw&&english?.value.raw){
    const data={};
    e.get("fields").forEach(field=>{
      const key=field.get("name");
      if(field.get(j_)===z_.DUPLICATE&&Object.hasOwn(english.value.data,key)){
        data[key]=english.value.data[key];
      }
    });
    const path=Z_(t,english.value.path,english.locale,e.get("folder"));
    i={locale:n,value:{...english.value,path,data,raw:""}};
    r=r.filter(entry=>entry.locale!==n);
  }else if(i&&!english){
    r=[...r,{locale:"en",value:{...i.value,data:{},raw:""}}];
  }
}
i||(i=r[0],console.warn`;
const collectionLocaleFilter = 'q_(e)?Jk(e,$_(e)):Qk(e)';
const listBothPostLocales = 'q_(e)?Jk(e,$_(e),e.get("name")==="posts"?"(?:ja|en)":void 0):Qk(e)';
const entryTitle = 'return o||"title"===i?o:r.getIn(y_("title"))';
const titleWithEnglishFallback = 'return (o||"title"===i?o:r.getIn(y_("title"))) || (e.get("name")==="posts"?t.getIn(["i18n","en","data","title"]):void 0)';
const workflowBranch = 'async createBranchAndPullRequest(e,t,n){return await this.createBranch(e,t),this.createPR(n,e)}';
const createWorkflowRef = 'async createBranchAndPullRequest(e,t,n){return await this.createRef("heads",e,t),this.createPR(n,e)}';
const removeUntrackedMedia = 'o=await Promise.all((t||[]).map(e=>this.diffFromFile(e))),s=[];for(const e of o.filter(e=>e.binary))n.some(t=>t.path===e.path)||s.push({path:e.path,sha:null});const l=await this.rebaseBranch(i),u=s.concat(e),c=await this.updateTree(l.sha,u,i,a)';
const rejectUntrackedMedia = `o=await Promise.all((t||[]).map(e=>this.diffFromFile(e)));
if(o.some(diff=>diff.binary&&!e.some(file=>file.path===diff.path))){
  throw new Error("素材の変更・削除は Git PR で行ってください。");
}
const l=await this.rebaseBranch(i),c=await this.updateTree(l.sha,e,i,a)`;
const workflowFailure = 'case Kv:return e.setIn(["entities",`${t.payload.collection}.${t.payload.slug}`,"isPersisting"],!1);';
const clearWorkflowPlaceholder = `case Kv:{
  const path=["entities",t.payload.collection+"."+t.payload.slug];
  const entry=e.getIn(path)?.delete("isPersisting");
  return entry?.size ? e.setIn(path,entry) : e.deleteIn(path);
}`;

// Display the site's input condition without changing Decap widget validation.
const fieldRequirement = 'children:i?mc(fc,{children:[a,gc("span",{children:` (${o("editor.editorControl.field.optional")})`})]}):a';
const displayRequirement = 'children:mc(fc,{children:[a,gc("span",{children:` (${e.get("lateed_requirement",i?o("editor.editorControl.field.optional"):"必須")})`})]})';

export async function stageCms(destination) {
  const vendor = join(root, 'cms-prototype/node_modules/decap-cms/dist');
  const bundle = await readFile(join(vendor, 'decap-cms.js'));
  const source = bundle.toString('utf8');
  if (
    createHash('sha256').update(bundle).digest('hex') !== decapIntegrity
    || [
      localAuth, handshakeStart, handshake, acknowledgeOnce, reply, workflowFailure, localeSerialization, localeFallback,
      collectionLocaleFilter, entryTitle, workflowBranch, removeUntrackedMedia, fieldRequirement,
    ].some(fragment => source.split(fragment).length !== 2)
  ) {
    throw new Error('Expected the reviewed Decap 3.20.0 distribution and patch locations.');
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

  for (const file of ['.htaccess', 'index.html', 'editor.css']) {
    await copyFile(join(sources, 'admin', file), join(admin, file));
  }
  // Expand YAML merges so Decap receives ordinary collection and widget objects.
  const config = parse(await readFile(join(sources, 'admin/config.yml'), 'utf8'), { merge: true });
  await writeFile(join(admin, 'config.yml'), stringify(config, { aliasDuplicateObjects: false }));
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: admin,
      emptyOutDir: false,
      copyPublicDir: false,
      license: { fileName: 'vendor/editor-licenses.md' },
      lib: {
        entry: join(sources, 'admin/editor.js'),
        name: 'LateedCmsEditor',
        formats: ['iife'],
        fileName: () => 'editor.js',
      },
    },
  });

  // Keep auth in memory and accept messages from the popup opened for this login.
  const productionBundle = source.replace(localAuth, memoryAuth)
    .replace(handshakeStart, 'handshakeCallback(e,t){let receive;const n=')
    .replace(handshake, 'r.source===this.authWindow&&' + handshake)
    .replace(acknowledgeOnce, acknowledgeRetries)
    .replace(reply, 'if(r.source===this.authWindow&&typeof r.data==="string"&&' + reply.slice(3));
  // A failed first save must not leave a placeholder mistaken for a remote workflow branch.
  // List, label and edit single-language news without creating an empty translation.
  // A new workflow PR must claim a fresh ref atomically, even after a successful slug check.
  // A save must never delete binary files that appeared on the PR after the editor opened.
  await writeFile(join(outputVendor, 'decap-cms.js'), productionBundle
    .replace(workflowFailure, clearWorkflowPlaceholder)
    .replace(localeFallback, singleLanguagePost)
    .replace(localeSerialization, omitEmptyLocale)
    .replace(collectionLocaleFilter, listBothPostLocales)
    .replace(entryTitle, titleWithEnglishFallback)
    .replace(workflowBranch, createWorkflowRef)
    .replace(removeUntrackedMedia, rejectUntrackedMedia)
    .replace(fieldRequirement, displayRequirement));
  for (const file of await readdir(vendor)) {
    if (/^(?:\d+\.decap-cms\.js(?:\.LICENSE\.txt)?|decap-cms\.js\.LICENSE\.txt|[a-f0-9]+\.wasm)$/.test(file)) {
      await copyFile(join(vendor, file), join(outputVendor, file));
    }
  }
  await copyFile(join(root, 'cms-prototype/device-validation/decap-LICENSE.txt'), join(outputVendor, 'decap-LICENSE.txt'));
  for (const name of ['image-size', 'mp4box']) {
    await copyFile(join(root, 'node_modules', name, 'LICENSE'), join(outputVendor, name + '-LICENSE.txt'));
  }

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
  for (const file of ['WEB-010A-owner.md', 'WEB-010A-acceptance.md', 'WEB-010C-owner.md', 'WEB-010C-AUTH-FIX01.md', 'WEB-012-owner.md', 'WEB-017-owner.md', 'WEB-018-owner.md', 'WEB-019-owner.md']) {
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
