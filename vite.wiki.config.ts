import { cpSync, readFileSync } from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { saidIn } from './wiki/activities.ts';
import { formFiles } from './wiki/form-data.ts';
import type { Read } from './wiki/form-data-types.ts';

/**
 * The public wiki (wiki/README.md): its own build into dist-wiki/, apart from the app, as the
 * admin site's is. It has no Supabase client and no service worker.
 */
const root = import.meta.dirname;
/** Set when it is built for its real address: until then, search engines are kept out. */
const LIVE = process.env.VITE_WIKI_LIVE === '1';
/** The map itself, and the heights its hills are shaded from. */
const MAP_TILES = 'https://tiles.openfreemap.org https://elevation-tiles-prod.s3.amazonaws.com';

/** The app's fonts, which the shared stylesheet names, and the club's drawing. */
function sharedFiles(): Plugin {
  let outDir = '';
  return {
    name: 'wiki-shared-files',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      cpSync(path.join(root, 'public/fonts'), path.join(outDir, 'fonts'), { recursive: true });
    },
  };
}

/** Which places have tennis, and so on, worked out now: wiki/said.ts would bring every page's text along. */
function saidFile(): Plugin {
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(path.join(root, `wiki/data/${name}.json`), 'utf8'));
  return {
    name: 'wiki-said',
    enforce: 'pre',
    load(id) {
      if (id.split('?')[0] !== path.join(root, 'wiki/said.ts')) return null;
      const pages = Object.assign(
        {},
        read('organization-pages'),
        read('organization-pages-europe'),
      ) as Parameters<typeof saidIn>[1];
      const organizations = read('organizations') as Parameters<typeof saidIn>[0];
      return `export const SAID = ${JSON.stringify(saidIn(organizations, pages))};`;
    },
  };
}

/** What the form for updates fills in (wiki/form-data.ts). */
function formData(): Plugin {
  const read = ((name: string) =>
    JSON.parse(
      readFileSync(
        path.join(
          root,
          name === 'camps' ? 'jobs/event-ingest/camps.json' : `wiki/data/${name}.json`,
        ),
        'utf8',
      ),
    )) as Read;
  return {
    name: 'wiki-form-data',
    // Not for the build that only writes the pages.
    apply: (config, { command }) => command === 'build' && !config.build?.ssr,
    generateBundle() {
      for (const [name, data] of formFiles(read))
        this.emitFile({
          type: 'asset',
          fileName: `form/${name}.json`,
          source: JSON.stringify(data),
        });
    },
  };
}

/** Google Analytics (wiki/analytics.ts). */
const COUNTED = 'https://*.google-analytics.com https://*.analytics.google.com';

/** Its headers: the page may talk to the map's server and the visit counter, so never to a database. */
function headersFile(): Plugin {
  const policy = [
    "default-src 'self'",
    "script-src 'self' https://www.googletagmanager.com",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${MAP_TILES} ${COUNTED}`,
    "font-src 'self'",
    // A guide's videos, once one is played, and an organization's posts, once asked for.
    'frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://www.facebook.com https://www.instagram.com',
    `connect-src 'self' ${MAP_TILES} https://www.googletagmanager.com ${COUNTED}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    name: 'wiki-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          `  Content-Security-Policy: ${policy}`,
          '  X-Content-Type-Options: nosniff',
          '  Referrer-Policy: strict-origin-when-cross-origin',
          ...(LIVE ? [] : ['  X-Robots-Tag: noindex, nofollow']),
          '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
          '  Cache-Control: no-cache',
          '/assets/*',
          '  ! Cache-Control',
          '  Cache-Control: public, max-age=31536000, immutable',
          // Asked for again on every page otherwise, and each time counts at Cloudflare.
          ...['fonts', 'guide', 'org-photos', 'photos'].flatMap((folder) => [
            `/${folder}/*`,
            '  ! Cache-Control',
            '  Cache-Control: public, max-age=604800',
          ]),
          '',
        ].join('\n'),
      });
    },
  };
}

export default defineConfig({
  root: path.join(root, 'wiki'),
  publicDir: path.join(root, 'wiki/public'),
  // Texts are put in the language of the page as they are drawn (wiki/languages/jsx-runtime.ts).
  plugins: [
    react({ jsxImportSource: 'wiki-words' }),
    tailwindcss(),
    saidFile(),
    formData(),
    sharedFiles(),
    headersFile(),
  ],
  resolve: {
    alias: { '@': path.join(root, 'src'), 'wiki-words': path.join(root, 'wiki/languages') },
  },
  build: {
    outDir: path.join(root, 'dist-wiki'),
    emptyOutDir: true,
  },
});
