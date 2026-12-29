// Makes dist-wiki/ ready for Cloudflare Pages, which holds wiki.ablebodied.org: files there are free
// and without limit, as long as _routes.json keeps them from the code. That (worker.ts, which
// wrangler builds in) runs only for /near, /update and the other languages.
//
//   node cloudflare/wiki/pages.mjs && wrangler pages deploy dist-wiki --project-name ablebodied-wiki
//
// After the Worker's own deploy, never before it: that one refuses a folder with a _worker.js.
import { writeFileSync } from 'node:fs';
import { LANGUAGE_IDS } from '../../wiki/languages/languages.ts';

const others = LANGUAGE_IDS.filter((id) => id !== 'en');
const include = ['/near', '/update', '/update/', ...others.flatMap((id) => [`/${id}`, `/${id}/*`])];
writeFileSync('dist-wiki/_routes.json', JSON.stringify({ version: 1, include, exclude: [] }));
writeFileSync('dist-wiki/_worker.js', "export { default } from '../cloudflare/wiki/worker.ts';\n");
