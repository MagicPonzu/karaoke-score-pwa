import {
  cp,
  mkdir,
  readdir,
  readFile,
  writeFile,
  rm,
  stat,
} from "node:fs/promises";
import { createHash } from "node:crypto";
const dist = new URL("../dist/", import.meta.url),
  root = new URL("../", import.meta.url);
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(new URL("app/", root), dist, { recursive: true });
const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
await writeFile(
  new URL("version.js", dist),
  "export const APP_VERSION = " + JSON.stringify(pkg.version) + ";\n",
);
const html = await readFile(new URL("index.html", dist), "utf8");
await writeFile(
  new URL("index.html", dist),
  html.replaceAll("__APP_VERSION__", pkg.version),
);
await mkdir(new URL("vendor/core/", dist), { recursive: true });
await mkdir(new URL("vendor/lang/", dist), { recursive: true });
await mkdir(new URL("licenses/", dist), { recursive: true });
for (const f of ["tesseract.min.js", "worker.min.js"])
  await cp(
    new URL(`node_modules/tesseract.js/dist/${f}`, root),
    new URL(`vendor/${f}`, dist),
  );
for (const f of await readdir(new URL("node_modules/tesseract.js-core/", root)))
  if (/\.wasm(\.js)?$/.test(f))
    await cp(
      new URL(`node_modules/tesseract.js-core/${f}`, root),
      new URL(`vendor/core/${f}`, dist),
    );
for (const lang of ["jpn", "eng"])
  await cp(
    new URL(
      `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
      root,
    ),
    new URL(`vendor/lang/${lang}.traineddata.gz`, dist),
  );
await cp(
  new URL("node_modules/tesseract.js/LICENSE.md", root),
  new URL("licenses/tesseract.js.txt", dist),
);
await cp(
  new URL("node_modules/tesseract.js-core/LICENSE", root),
  new URL("licenses/tesseract-core.txt", dist),
);
await writeFile(
  new URL("licenses/language-data.txt", dist),
  "Japanese and English LSTM traineddata, @tesseract.js-data 1.0.0. Package metadata: MIT. Training data source: https://github.com/naptha/tessdata (Apache-2.0). Apache license is included in tesseract.js.txt. No user photographs or records are included.\n",
);
let initialBytes = 0;
async function count(dir = "") {
  for (const d of await readdir(new URL(dir, dist), { withFileTypes: true })) {
    if (d.isDirectory()) await count(dir + d.name + "/");
    else initialBytes += (await stat(new URL(dir + d.name, dist))).size;
  }
}
await count();
await writeFile(
  new URL("build-info.json", dist),
  JSON.stringify({ initialDownloadMiB: Math.ceil(initialBytes / 1024 / 1024) }),
);
const files = [];
async function walk(dir = "") {
  for (const d of await readdir(new URL(dir, dist), { withFileTypes: true })) {
    const path = dir + d.name;
    if (d.isDirectory()) await walk(path + "/");
    else files.push(path);
  }
}
await walk();
files.sort();
const hash = createHash("sha256");
let bytes = 0;
for (const f of files) {
  const content = await readFile(new URL(f, dist));
  hash.update(f).update(content);
  bytes += content.length;
}
const version = hash.digest("hex").slice(0, 16);
await writeFile(
  new URL("sw.js", dist),
  `
const CACHE='karaoke-${version}';
const BASE=new URL('./',self.location.href);
const PATHS=${JSON.stringify(["./", ...files])};
const URLS=PATHS.map(p=>new URL(p,BASE).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);try{for(const url of URLS){const r=await fetch(url,{cache:'reload'});if(!r.ok)throw Error('Asset unavailable');await cache.put(url,r);}}catch(e){await caches.delete(CACHE);throw e;}})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{await self.clients.claim();})()));
// Keep older releases while an older open tab may still use them; no automatic DB deletion.
self.addEventListener('message',event=>{if(event.data==='ACTIVATE')self.skipWaiting();if(event.data==='CHECK_READY')event.waitUntil((async()=>{const cache=await caches.open(CACHE);let ready=true;for(const url of URLS)if(!await cache.match(url)){ready=false;break;}event.ports[0]?.postMessage({ready,version:'${version}',bytes:${bytes}});})());});
self.addEventListener('fetch',event=>{const url=event.request.url;if(event.request.method!=='GET'||!URLS.includes(url))return;event.respondWith((async()=>{const cached=await(await caches.open(CACHE)).match(url);return cached||fetch(event.request);})());});
`,
);
await writeFile(
  new URL("release.json", dist),
  JSON.stringify(
    { version, bytes, files: files.length, stage: "iphone-validation-pending" },
    null,
    2,
  ),
);
console.log(
  `Built dist: ${files.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB, release ${version}. Only dist/ is a publication candidate.`,
);
