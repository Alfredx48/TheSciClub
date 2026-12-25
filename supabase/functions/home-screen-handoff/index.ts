/**
 * home-screen-handoff: signs the iPhone Home Screen app in with the Safari
 * sign-in it was added from (the owner, 2026-10-11; 20261012100000).
 *
 * `POST { code }`, with no session: the app has none yet, which is the point.
 * The code is the single-use one a signed-in Safari tab left in a cookie, which
 * iOS copied into the app when it was added. Redeeming it answers the account's
 * address; Auth's admin generate_link then makes a one-time sign-in for it,
 * and the app exchanges its hash for a session of its own (verifyOtp). Nothing
 * is emailed, so the database is told which token it is before the app gets it
 * (name_hand_off_token, 20261225050000). The rules are in handler.ts.
 *
 * `POST { pairing }` is the other way in (the owner, 2026-10-14;
 * 20261015010000): the secret the app kept when it sent the member to Chrome or
 * Safari for Google, collecting the sign-in that browser left for it.
 *
 * `POST { code, verifier }` is the iPhone app's, sent a code by /app-sign-in in
 * the member's browser with the secret it kept (20261115110000).
 *
 * verify_jwt is off in config.toml: the caller has no JWT to verify.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { CORS, corsReply, SUPABASE_URL, serviceHeaders, serviceRpc } from '../_shared/service.ts';
import { handOff } from './handler.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return corsReply(405, { error: 'POST only' });
  const payload: unknown = await request.json().catch(() => null);
  const result = await handOff(payload, {
    async redeem(code) {
      const response = await serviceRpc('start_home_screen_handoff', { code });
      if (!response.ok) {
        console.error('home-screen-handoff: redeem failed', response.status);
        return null;
      }
      const email: unknown = await response.json();
      return typeof email === 'string' && email !== '' ? email : null;
    },
    async redeemWithSecret(code, verifier) {
      const response = await serviceRpc('start_app_handoff', { code, verifier });
      if (!response.ok) {
        console.error('home-screen-handoff: redeem with secret failed', response.status);
        return null;
      }
      const email: unknown = await response.json();
      return typeof email === 'string' && email !== '' ? email : null;
    },
    async redeemPairing(secret) {
      const response = await serviceRpc('start_home_screen_pairing', { secret });
      if (!response.ok) {
        console.error('home-screen-handoff: redeem pairing failed', response.status);
        return null;
      }
      const email: unknown = await response.json();
      return typeof email === 'string' && email !== '' ? email : null;
    },
    async signInHash(email) {
      const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: serviceHeaders,
        body: JSON.stringify({ type: 'magiclink', email }),
      });
      if (!response.ok) {
        console.error('home-screen-handoff: generate_link failed', response.status);
        return null;
      }
      const link = (await response.json()) as {
        hashed_token?: string;
        properties?: { hashed_token?: string };
      };
      return link.hashed_token ?? link.properties?.hashed_token ?? null;
    },
    async nameToken(started, tokenHash) {
      const response = await serviceRpc('name_hand_off_token', {
        p_hand_off: started,
        p_token: tokenHash,
      });
      if (!response.ok) {
        console.error('home-screen-handoff: name_hand_off_token failed', response.status);
        return false;
      }
      return (await response.json()) === true;
    },
  });
  return corsReply(result.status, result.body);
});
