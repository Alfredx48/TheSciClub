/**
 * apple-revoke: revokes the Apple tokens queued when an Apple identity was
 * deleted, with an account or by unlinking (20261022160000). The rules are in
 * handler.ts.
 *
 * Called through pg_net by private.apple_revoke_send, after a deletion and
 * once a day while anything waits, with an empty body: it reads the queue
 * itself, so no token travels in the call. verify_jwt is off in config.toml
 * (the database has no JWT). Instead the call carries the vault's
 * apple_revoke_secret as x-revoke-secret; like push-notify, this function
 * never holds it, and apple_revocations_due says yes or no (401 otherwise).
 *
 * Secrets: APPLE_TEAM_ID, APPLE_SIWA_KEY_ID, APPLE_SIWA_KEY_P8.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import {
  APPLE_REVOKE_URL,
  appleClientSecret,
  appleKeyFrom,
  postToApple,
} from '../_shared/apple.ts';
import { reply, serviceRpc } from '../_shared/service.ts';
import { type Deps, type DueRow, revokeDue } from './handler.ts';

const KEY = appleKeyFrom((name) => Deno.env.get(name));

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  const secret = request.headers.get('x-revoke-secret');
  if (!secret) return reply(401, { error: 'not the database' });
  const key = KEY;
  if (!key) {
    console.error('apple-revoke: APPLE_TEAM_ID, APPLE_SIWA_KEY_ID or APPLE_SIWA_KEY_P8 is not set');
    return reply(500, { error: 'not configured' });
  }
  const deps: Deps = {
    async due(given) {
      const response = await serviceRpc('apple_revocations_due', { p_secret: given });
      // A wrong secret is 42501, which PostgREST answers with 401 or 403.
      if (response.status === 401 || response.status === 403) return 'refused';
      if (!response.ok) {
        console.error('apple-revoke: apple_revocations_due failed', response.status);
        return null;
      }
      return (await response.json()) as DueRow[];
    },
    async revoke(client, token) {
      return postToApple(APPLE_REVOKE_URL, {
        client_id: client,
        client_secret: await appleClientSecret(key, client),
        token,
        token_type_hint: 'refresh_token',
      });
    },
    async done(id, error) {
      const response = await serviceRpc('apple_revocation_done', { p_id: id, p_error: error });
      if (!response.ok)
        console.error('apple-revoke: apple_revocation_done failed', response.status);
    },
    log: (message) => {
      console.error(message);
    },
  };
  const result = await revokeDue(secret, deps);
  return reply(result.status, result.body);
});
