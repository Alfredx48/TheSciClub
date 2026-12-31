/**
 * The live site's Worker while the analytics pilot is on (wrangler.toml, --env live-pilot): the
 * same site, and four same-origin addresses passed to the pilot's private Worker (worker.ts).
 * While it is off the site is deployed from worker.ts alone, with none of this.
 */
import site, { type Env } from '../worker.ts';
import { VISITOR } from './visitor.ts';

const ORIGIN = 'https://thesciclub.com';
const PATHS = ['/analytics/identity', '/analytics/flags', '/analytics/events', '/analytics/replay'];
// All the gateway reads. Never the cookies, the page's address or anything else a browser adds.
const HEADERS = [
  'Origin',
  'Content-Type',
  'Content-Length',
  'Content-Encoding',
  'X-Trial-Proof',
  'Sec-GPC',
  'DNT',
];

export interface PilotSiteEnv extends Env {
  PILOT?: { fetch(request: Request): Promise<Response> };
}

const answer = (status: number) =>
  new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

async function toPilot(request: Request, url: URL, env: PilotSiteEnv): Promise<Response> {
  if (
    !env.PILOT ||
    request.method !== 'POST' ||
    url.origin !== ORIGIN ||
    request.headers.get('Origin') !== ORIGIN ||
    url.search ||
    !PATHS.includes(url.pathname)
  )
    return answer(404);
  const headers = new Headers({ [VISITOR]: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
  for (const name of HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // The member's own token goes to the one address that checks it.
  const token = request.headers.get('Authorization');
  if (token && url.pathname === '/analytics/identity') headers.set('Authorization', token);
  try {
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers,
      body: request.body,
      redirect: 'manual',
      duplex: 'half',
    };
    return await env.PILOT.fetch(new Request(ORIGIN + url.pathname, init));
  } catch {
    return answer(503);
  }
}

export default {
  fetch(request: Request, env: PilotSiteEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/analytics/')) return toPilot(request, url, env);
    return site.fetch(request, env);
  },
};
