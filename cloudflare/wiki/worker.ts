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

/**
 * The only code the wiki runs at Cloudflare, and all that counts there toward the 100,000 requests
 * a day it shares with the club's app: every page is a file (wiki/languages/apart.ts). An address
 * that comes here is listed in wrangler.toml, and none may be one that crawlers go through.
 */
export default {
  fetch: (request: Request, env: Env): Response | Promise<Response> =>
    new URL(request.url).pathname === '/near' ? near(request) : env.ASSETS.fetch(request),
};
