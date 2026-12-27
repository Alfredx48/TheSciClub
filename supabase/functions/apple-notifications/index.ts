/**
 * apple-notifications: Sign in with Apple's server-to-server notifications
 * (consent-revoked, account-delete, email-disabled, email-enabled). The rules
 * are in handler.ts; what is kept, in 20261022170000.
 *
 * Its URL goes in the Apple Developer portal: Identifiers → the primary App
 * ID → Sign In with Apple → Server-to-Server Notification Endpoint.
 * verify_jwt is off in config.toml: Apple sends no Supabase JWT, and its own
 * signature is what is checked.
 *
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { APPLE_KEYS_URL } from '../_shared/apple.ts';
import { reply, serviceRpc } from '../_shared/service.ts';
import { type AppleJwk, appleKeyCache, type Deps, receiveNotification } from './handler.ts';

const deps: Deps = {
  keys: appleKeyCache(async () => {
    try {
      const response = await fetch(APPLE_KEYS_URL);
      if (!response.ok) return null;
      return ((await response.json()) as { keys?: AppleJwk[] }).keys ?? [];
    } catch {
      return null;
    }
  }, Date.now),
  async record(sub, kind, email, jti) {
    const response = await serviceRpc('apple_notification_record', {
      p_sub: sub,
      p_kind: kind,
      p_email: email,
      p_jti: jti,
    });
    if (!response.ok) {
      console.error('apple-notifications: apple_notification_record failed', response.status);
      return null;
    }
    return ((await response.json()) as unknown) === true;
  },
  nowSeconds: () => Math.floor(Date.now() / 1000),
  log: (message) => {
    console.log(message);
  },
};

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  const payload: unknown = await request.json().catch(() => null);
  const result = await receiveNotification(payload, deps);
  return reply(result.status, result.body);
});
