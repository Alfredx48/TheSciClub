/**
 * The site on Cloudflare (the owner, 2026-11-20: Netlify's credits ran out on
 * deploys). The built app is served as static assets (wrangler.toml, [assets]);
 * this script runs only for the paths in run_worker_first, the ones the three
 * Netlify edge functions answered, and runs those same functions unchanged.
 *
 * They read their settings as Netlify.env.get(...) and serve the page with
 * context.next(); here Netlify's env is the Worker's vars and next() is the
 * asset that would have been served.
 */

import eventPreview from '../netlify/edge-functions/event-preview.ts';
import topicPreview from '../netlify/edge-functions/topic-preview.ts';
import youtubeEmbed from '../netlify/edge-functions/youtube-embed.ts';
import { controlPage } from './autofill-controls.ts';
import { homeFirst } from './home-first.ts';

export interface Env {
  AUTOFILL_CONTROLS?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

type Handler = (request: Request, context: { next: () => Promise<Response> }) => Promise<Response>;

/** Which edge function answers a path, as netlify.toml's [[edge_functions]] said. */
export function handlerFor(path: string): Handler | null {
  // /embed/youtube too: the assets redirect a .html path to the one without.
  if (path === '/embed/youtube.html' || path === '/embed/youtube') return youtubeEmbed;
  if (path === '/e' || path.startsWith('/e/')) return eventPreview;
  if (path === '/events' || path.startsWith('/events/')) return eventPreview;
  if (path.startsWith('/chat/rooms/')) return topicPreview;
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (
      url.pathname === '/_staging/control-email.html' ||
      url.pathname === '/_staging/control-code.html'
    ) {
      if (env.AUTOFILL_CONTROLS !== 'tests' || !['HEAD', 'GET'].includes(request.method)) {
        return new Response(null, { status: 404 });
      }
      return controlPage(
        url.pathname.endsWith('code.html'),
        env.VITE_SUPABASE_URL ?? '',
        env.VITE_SUPABASE_ANON_KEY ?? '',
        request.method === 'HEAD',
      );
    }
    const settings: Record<string, string | undefined> = {
      VITE_SUPABASE_URL: env.VITE_SUPABASE_URL,
      VITE_SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY,
    };
    (globalThis as { Netlify?: unknown }).Netlify = {
      env: { get: (name: string) => settings[name] },
    };
    if (url.pathname === '/near') {
      return near(request);
    }
    if (url.pathname === '/rest/v1/rpc/home_first_cards') {
      return homeFirst(request, env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
    }
    // The assets answer a .html path with a redirect to the path without; the
    // app frames /embed/youtube.html, so that page is served where it is asked.
    //
    // And /index.html is the page itself, not a redirect to / (the owner, 2026-11-21: "Response
    // served by service worker has redirections"). The installed app's worker asks for it by that
    // name when its copy of the site is gone, and Safari will not show a page that was redirected.
    // Netlify answered it with a 200.
    const asset =
      url.pathname === '/embed/youtube.html'
        ? new Request(new URL(`/embed/youtube${url.search}`, url), request)
        : url.pathname === '/index.html'
          ? new Request(new URL(`/${url.search}`, url), request)
          : request;
    const next = () => env.ASSETS.fetch(asset);
    const handler = handlerFor(url.pathname);
    if (handler) return await handler(request, { next });
    const response = await next();
    return missingFile(url.pathname, response) ? notFound() : response;
  },
};

/**
 * A file the site does not have, answered with the app's page instead.
 *
 * Any path with no file is the app's page (wrangler.toml, single-page-application), and a request
 * for a file that is not a page comes here. Under /assets/ that page went out marked to be kept
 * for a year (netlify.toml's /assets/* header), and Cloudflare kept it: on 2026-12-04, an
 * installed app asking for a new build's files a moment before they were everywhere left about
 * thirty of them as the page on tests.thesciclub.com, and every screen that needed one was blank.
 */
export function missingFile(path: string, response: Response): boolean {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const isFile = last.includes('.') && !/\.html?$/.test(last);
  return isFile && (response.headers.get('content-type') ?? '').startsWith('text/html');
}

/** Not found, and kept nowhere: the file may be there a moment later. */
function notFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

interface FromCloudflare extends Request {
  cf?: { latitude?: string; longitude?: string };
}

const rounded = (degrees = ''): number | null => {
  if (degrees === '') return null;
  const value = Number(degrees);
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
};

/**
 * Rough location from Cloudflare's edge (~10 km), so the map can open near a member who has not
 * set a home city without asking for GPS. Told to that visitor alone, kept nowhere.
 */
export function near({ cf }: FromCloudflare): Response {
  return Response.json(
    { latitude: rounded(cf?.latitude), longitude: rounded(cf?.longitude) },
    { headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } },
  );
}
