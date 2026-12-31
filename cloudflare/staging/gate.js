import { createLocalJWKSet, jwtVerify } from 'jose';
import { homeFirst } from '../home-first.ts';
import { mapsLink } from '../maps-link.ts';
import { controlPage } from './controls.js';
import { deliver, emailLogin } from './email.js';
import jwks from './keys.json';

const keys = createLocalJWKSet(jwks);
const origin = 'https://staging.thesciclub.com';
const common = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};
const deny = () => new Response('Restricted staging', { status: 401, headers: common });
async function valid(token, env) {
  if (!token || token.length > 6000 || !env.STAGING_IDS) return false;
  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ['ES256'],
      issuer: `${env.VITE_SUPABASE_URL}/auth/v1`,
      audience: 'authenticated',
      requiredClaims: ['exp', 'sub', 'session_id'],
    });
    return (
      payload.amr?.some((a) => a.method === 'otp') &&
      payload.role === 'authenticated' &&
      JSON.parse(env.STAGING_IDS).includes(payload.sub)
    );
  } catch {
    return false;
  }
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.origin !== origin || !env.STAGING_IDS) return deny();
    if (
      url.pathname === '/_staging/control-email.html' ||
      url.pathname === '/_staging/control-code.html'
    ) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return deny();
      return controlPage(
        url.pathname === '/_staging/control-code.html',
        common,
        req.method === 'HEAD',
      );
    }
    if (url.pathname === '/_staging/deliver') return deliver(req, env);
    if (url.pathname === '/_staging/request' || url.pathname === '/_staging/verify')
      return emailLogin(req, env, url.pathname.endsWith('/verify'), valid, ctx);
    if (url.pathname === '/_staging/login') return Response.redirect(`${origin}/join`, 302);
    if (url.pathname === '/rest/v1/rpc/home_first_cards') {
      if (!(await valid(req.headers.get('authorization')?.replace(/^Bearer /i, ''), env)))
        return deny();
      return homeFirst(req, env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
    }
    if (url.pathname === '/maps-link') return mapsLink(req);
    // Only the static app is public. Member requests go to the restricted project.
    if (
      !['GET', 'HEAD'].includes(req.method) ||
      /^\/(?:rest|storage|auth\/v1|functions|realtime|_staging)(?:\/|$)/.test(url.pathname)
    )
      return deny();
    const res = await env.ASSETS.fetch(
      new Request(req.url, {
        method: req.method,
        headers: { accept: req.headers.get('accept') || '*/*' },
      }),
    );
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(common)) out.headers.set(k, v);
    if (req.headers.get('cookie')?.includes('__Host-stage='))
      out.headers.set(
        'set-cookie',
        '__Host-stage=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
      );
    return out;
  },
};
