/**
 * After the wiki's `vite build`: write every page of it as HTML with its words in it, and with
 * VITE_WIKI_LIVE=1, for its real address, the sitemap and a robots.txt that lets search engines in.
 * Built rather than loaded, so that its pictures have the names the browser's build gave them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const OUT = path.resolve('dist-wiki');
const BUNDLE = path.resolve('node_modules/.cache/wiki-pages');
const REPORTS = path.resolve('node_modules/.cache/wiki-languages');
const live = process.env.VITE_WIKI_LIVE === '1';

if (isMainThread) {
  await build({
    configFile: 'vite.wiki.config.ts',
    logLevel: 'error',
    build: {
      ssr: path.resolve('wiki/written-pages.tsx'),
      outDir: BUNDLE,
      emptyOutDir: true,
      copyPublicDir: false,
    },
  });
}
const {
  begin,
  fileOf,
  hrefOf,
  LANGUAGE_IDS,
  packed,
  packOf,
  PAGES,
  report,
  ROBOTS_TXT,
  sitemaps,
  toldShares,
  write,
} = await import(pathToFileURL(path.join(BUNDLE, 'written-pages.js')).href);
const shell = isMainThread
  ? await readFile(path.join(OUT, 'index.html'), 'utf8')
  : workerData.shell;

/** The size of one of our own WebP pictures, from the start of its file. */
const sizes = new Map();
function sizeOf(src) {
  if (!sizes.has(src)) sizes.set(src, readSize(path.join('wiki/public', src)));
  return sizes.get(src);
}
function readSize(file) {
  if (!file.endsWith('.webp') || !existsSync(file)) return undefined;
  const bytes = readFileSync(file);
  const kind = bytes.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
  if (kind === 'VP8 ') return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  if (kind !== 'VP8L') return undefined;
  const bits = bytes.readUInt32LE(21);
  return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
}

/** Every page in one language. */
async function writeIn(language) {
  begin(language);
  const packs = new Map();
  for (const written of PAGES) {
    const html = await write(shell, written, live, sizeOf);
    if (language === 'en') {
      const file = path.join(OUT, fileOf(written.page));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, html);
      continue;
    }
    const rest = hrefOf(written.page, '', 'en');
    const pack = packOf(language, rest);
    if (!packs.has(pack)) packs.set(pack, new Map());
    packs.get(pack).set(rest, gzipSync(html, { level: 9 }));
  }
  if (language === 'en') return null;
  await mkdir(path.join(OUT, 'packs', language), { recursive: true });
  for (const [pack, pages] of packs) await writeFile(path.join(OUT, pack), packed(pages));
  // What to translate next, and what to throw away (wiki/languages/README.md).
  const { missed, unused } = report();
  await mkdir(REPORTS, { recursive: true });
  await writeFile(
    path.join(REPORTS, `${language}.json`),
    JSON.stringify({ missed, unused }, null, 1),
  );
  return `  ${language}: ${missed.length} texts not translated, ${unused.length} not used`;
}

if (isMainThread) {
  // An address that names no page: the front page, for the browser to fill in.
  await writeFile(path.join(OUT, '404.html'), shell);
  const shares = toldShares();
  await mkdir(path.join(OUT, path.dirname(shares[0][0])), { recursive: true });
  for (const [name, share] of shares) await writeFile(path.join(OUT, name), share);
  // Each language takes most of a minute, so they are shared out.
  const waiting = [...LANGUAGE_IDS];
  const help = async () => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { shell } });
    for (let language = waiting.shift(); language; language = waiting.shift()) {
      const said = await new Promise((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.postMessage(language);
      });
      worker.removeAllListeners('error');
      if (said) console.log(said);
    }
    await worker.terminate();
  };
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, help));
  if (live) {
    for (const [name, xml] of sitemaps()) await writeFile(path.join(OUT, name), xml);
    await writeFile(path.join(OUT, 'robots.txt'), ROBOTS_TXT);
  }
  await rm(BUNDLE, { recursive: true, force: true });
  console.log(
    `  ${PAGES.length} pages in ${LANGUAGE_IDS.length} languages in dist-wiki/${live ? '' : ', kept out of search engines'}`,
  );
} else {
  parentPort.on('message', async (language) => parentPort.postMessage(await writeIn(language)));
}
