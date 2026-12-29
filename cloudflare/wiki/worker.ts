interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface FromCloudflare extends Request {
  cf?: { latitude?: string; longitude?: string };
}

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

/**
 * The only code the wiki runs at Cloudflare, and all that counts there toward the 100,000 requests
 * a day it shares with the club's app: every page is a file (wiki/languages/apart.ts). An address
 * that comes here is listed in wrangler.toml, and none may be one that crawlers go through.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/near') return near(request);
    if (/^\/update\/?$/.test(pathname)) return updateForm(request);
    return env.ASSETS.fetch(request);
  },
};
