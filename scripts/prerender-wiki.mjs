/**
 * After the wiki's `vite build`: write every page of it as HTML with its words in it, and with
 * VITE_WIKI_LIVE=1, for its real address, the sitemap and a robots.txt that lets search engines in.
 * Built rather than loaded, so that its pictures have the names the browser's build gave them.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const OUT = path.resolve('dist-wiki');
const BUNDLE = path.resolve('node_modules/.cache/wiki-pages');
const REPORTS = path.resolve('node_modules/.cache/wiki-languages');
const live = process.env.VITE_WIKI_LIVE === '1';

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
  sitemap,
  write,
} = await import(pathToFileURL(path.join(BUNDLE, 'written-pages.js')).href);
const shell = await readFile(path.join(OUT, 'index.html'), 'utf8');
// An address that names no page: the front page, for the browser to fill in.
await writeFile(path.join(OUT, '404.html'), shell);
for (const language of LANGUAGE_IDS) {
  begin(language);
  const packs = new Map();
  for (const written of PAGES) {
    const html = await write(shell, written, live);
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
  if (language === 'en') continue;
  await mkdir(path.join(OUT, 'packs', language), { recursive: true });
  for (const [pack, pages] of packs) await writeFile(path.join(OUT, pack), packed(pages));
  // What to translate next, and what to throw away (wiki/languages/README.md).
  const { missed, unused } = report();
  await mkdir(REPORTS, { recursive: true });
  await writeFile(
    path.join(REPORTS, `${language}.json`),
    JSON.stringify({ missed, unused }, null, 1),
  );
  console.log(`  ${language}: ${missed.length} texts not translated, ${unused.length} not used`);
}
begin('en');
if (live) {
  await writeFile(path.join(OUT, 'sitemap.xml'), sitemap());
  await writeFile(path.join(OUT, 'robots.txt'), ROBOTS_TXT);
}
await rm(BUNDLE, { recursive: true, force: true });
console.log(
  `  ${PAGES.length} pages in ${LANGUAGE_IDS.length} languages in dist-wiki/${live ? '' : ', kept out of search engines'}`,
);
