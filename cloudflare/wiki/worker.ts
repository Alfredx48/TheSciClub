import { languageIn } from '../../wiki/languages/languages';
import { packOf, pageIn, tidy } from '../../wiki/languages/packs';
import { AI_TRAINING } from '../../wiki/robots';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface FromCloudflare extends Request {
  cf?: { latitude?: string; longitude?: string };
}

/** For those that read on whatever robots.txt says. English pages never come through here. */
const REFUSED = new RegExp(`\\b(?:${AI_TRAINING.join('|')})\\b`, 'i');

const rounded = (degrees = '') => (degrees === '' ? null : Math.round(Number(degrees) * 10) / 10);

/**
 * About where the visitor is, so that the map opens around them. Cloudflare works it out from the
 * connection. It is rounded to about 10 km, told to that visitor alone, and written down nowhere.
 */
export function near({ cf }: FromCloudflare): Response {
  return Response.json(
    { latitude: rounded(cf?.latitude), longitude: rounded(cf?.longitude) },
    { headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } },
  );
}

/** A page in another language, out of the file it shares with others (wiki/languages/packs.ts). */
async function translated(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const address = tidy(url.pathname);
  const { language, rest } = languageIn(address);
  const known = request.headers.get('If-None-Match');
  const pack = await env.ASSETS.fetch(
    new Request(new URL(packOf(language, rest), url), {
      headers: known ? { 'If-None-Match': known } : {},
    }),
  );
  // With the site's headers on it (_headers), which a Worker's own answers do not get.
  if (pack.status === 304) return pack;
  const page = pack.ok ? pageIn(await pack.arrayBuffer(), rest) : null;
  // The page that says so.
  if (!page) return env.ASSETS.fetch(request);
  if (address !== url.pathname)
    return new Response(null, { status: 307, headers: { Location: address + url.search } });
  const headers = new Headers(pack.headers);
  headers.delete('Content-Length');
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Encoding', 'gzip');
  // It is compressed already.
  const answer: ResponseInit & { encodeBody: 'manual' } = { headers, encodeBody: 'manual' };
  return new Response(request.method === 'HEAD' ? null : page, answer);
}

/** The site that the update form is part of. It sends whoever opens the form there to /update here. */
const FORM_SITE = 'https://ablebodied.org';

/** /update: the form, its files from the site it is part of. */
async function updateForm(request: Request): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  if (pathname !== '/update')
    return new Response(null, { status: 307, headers: { Location: `/update${search}` } });
  const form = await fetch(`${FORM_SITE}/update/`, { cf: { cacheTtl: 60 } } as RequestInit).catch(
    () => null,
  );
  if (!form?.ok)
    return new Response('The form cannot be reached right now. Please try again in a minute.\n', {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' },
    });
  const page = (await form.text()).replace(/ (src|href)="\/(?!\/)/g, ` $1="${FORM_SITE}/`);
  return new Response(request.method === 'HEAD' ? null : page, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/near') return near(request);
    if (REFUSED.test(request.headers.get('User-Agent') ?? ''))
      return new Response('This crawler may not read the wiki.\n', { status: 403 });
    if (/^\/update\/?$/.test(pathname)) return updateForm(request);
    return languageIn(pathname).language === 'en'
      ? env.ASSETS.fetch(request)
      : translated(request, env);
  },
};
