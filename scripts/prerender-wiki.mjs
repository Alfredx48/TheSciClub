/**
 * After the wiki's `vite build`: write every page of it as HTML with its words in it, and with
 * VITE_WIKI_LIVE=1, for its real address, the sitemap and a robots.txt that lets search engines in.
 * Built rather than loaded, so that its pictures have the names the browser's build gave them.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

const OUT = path.resolve('dist-wiki');
const BUNDLE = path.resolve('node_modules/.cache/wiki-pages');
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
const { fileOf, PAGES, ROBOTS_TXT, sitemap, write } = await import(
  pathToFileURL(path.join(BUNDLE, 'written-pages.js')).href
);
const shell = await readFile(path.join(OUT, 'index.html'), 'utf8');
// An address that names no page: the front page, for the browser to fill in.
await writeFile(path.join(OUT, '404.html'), shell);
for (const written of PAGES) {
  const { page } = written;
  const file = path.join(OUT, fileOf(page));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, await write(shell, written, live));
}
if (!live) {
  // Until the old wiki has moved, what is still on it is at its address of today.
  const redirects = path.join(OUT, '_redirects');
  const rules = await readFile(redirects, 'utf8');
  await writeFile(redirects, rules.replaceAll('//wiki1.ablebodied.org', '//wiki.ablebodied.org'));
}
if (live) {
  await writeFile(path.join(OUT, 'sitemap.xml'), sitemap());
  await writeFile(path.join(OUT, 'robots.txt'), ROBOTS_TXT);
}
await rm(BUNDLE, { recursive: true, force: true });
console.log(`  ${PAGES.length} pages in dist-wiki/${live ? '' : ', kept out of search engines'}`);
