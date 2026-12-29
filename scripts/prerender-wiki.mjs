/**
 * After the wiki's `vite build`: write every page of it as HTML with its words in it, and with
 * VITE_WIKI_LIVE=1, for its real address, the sitemap and a robots.txt that lets search engines in.
 * Built rather than loaded, so that its pictures have the names the browser's build gave them.
 */
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { build } from 'vite';

const OUT = path.resolve('dist-wiki');
const BUNDLE = path.resolve('node_modules/.cache/wiki-pages');
const REPORTS = path.resolve('node_modules/.cache/wiki-languages');
/** Cloudflare's free plan holds 20,000. */
const MOST_FILES = 19_800;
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
  isApart,
  LANGUAGE_IDS,
  ownOf,
  PAGES,
  report,
  rewrites,
  ROBOTS_TXT,
  shareOf,
  sitemaps,
  toldShares,
  write,
  writeShared,
} = await import(pathToFileURL(path.join(BUNDLE, 'written-pages.js')).href);
const shell = isMainThread
  ? await readFile(path.join(OUT, 'index.html'), 'utf8')
  : workerData.shell;

const put = async (name, words) => {
  const file = path.join(OUT, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, words);
};

/** Every page in one language. */
async function writeIn(language) {
  begin(language);
  const shares = {};
  for (const written of PAGES) {
    if (language === 'en' || !isApart(written.page)) {
      await put(fileOf(written.page), await write(shell, written, live));
      continue;
    }
    const share = shareOf(language, written.page);
    shares[share] ??= {};
    shares[share][written.page] = await ownOf(written);
  }
  if (language === 'en') return null;
  for (const [name, share] of Object.entries(shares)) await put(name, JSON.stringify(share));
  await put(...writeShared(shell, live));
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
  await appendFile(path.join(OUT, '_redirects'), rewrites());
  for (const [name, share] of toldShares()) await put(name, share);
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
  const all = await readdir(OUT, { recursive: true, withFileTypes: true });
  const files = all.filter((one) => one.isFile()).length;
  if (files > MOST_FILES)
    throw new Error(`${files} files, and Cloudflare holds 20,000: see wiki/languages/apart.ts`);
  console.log(
    `  ${PAGES.length} pages in ${LANGUAGE_IDS.length} languages and ${files} files in dist-wiki/${live ? '' : ', kept out of search engines'}`,
  );
} else {
  parentPort.on('message', async (language) => parentPort.postMessage(await writeIn(language)));
}
