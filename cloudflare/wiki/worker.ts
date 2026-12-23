/**
 * The public wiki's one answer that is not a file: about where the visitor is, so that the map
 * opens around them. Cloudflare works it out from the connection. It is rounded to about 10 km,
 * told to that visitor alone, and written down nowhere.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface FromCloudflare extends Request {
  cf?: { latitude?: string; longitude?: string };
}

const rounded = (degrees = '') => (degrees === '' ? null : Math.round(Number(degrees) * 10) / 10);

export function near({ cf }: FromCloudflare): Response {
  return Response.json(
    { latitude: rounded(cf?.latitude), longitude: rounded(cf?.longitude) },
    { headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } },
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return new URL(request.url).pathname === '/near' ? near(request) : env.ASSETS.fetch(request);
  },
};
