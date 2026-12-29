// Makes dist-wiki/ ready for Cloudflare Pages, which holds wiki.ablebodied.org: files there are free
// and without limit, as long as _routes.json keeps them from the code. That (worker.ts, which
// wrangler builds in) runs only for the addresses that wrangler.toml lists.
//
//   node cloudflare/wiki/pages.mjs && wrangler pages deploy dist-wiki --project-name ablebodied-wiki
//
// After the Worker's own deploy, never before it: that one refuses a folder with a _worker.js.
import { readFileSync, writeFileSync } from 'node:fs';

const [, list] = /^run_worker_first = (.*)$/m.exec(
  readFileSync(new URL('wrangler.toml', import.meta.url), 'utf8'),
);
const include = JSON.parse(list);
writeFileSync('dist-wiki/_routes.json', JSON.stringify({ version: 1, include, exclude: [] }));
writeFileSync('dist-wiki/_worker.js', "export { default } from '../cloudflare/wiki/worker.ts';\n");
