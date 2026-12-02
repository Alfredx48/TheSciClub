/**
 * admin-digest: the administrators' Monday email and alerts (20261201140000).
 *
 * Called each morning through pg_net by `admin_digest_send` with the vault's
 * `admin_digest_secret`. It asks `admin_digest_due`, which checks that secret,
 * what to send today (most days nothing), and emails it through Resend to each
 * administrator who has not turned it off.
 *
 * Deployed with `verify_jwt = false`, like sign-in-reminder: the caller is the
 * database. Without the secret the database refuses.
 *
 * Secrets: RESEND_API_KEY, and optionally DIGEST_FROM. SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { settingsUrl, unsubscribeHeaders } from '../_shared/unsubscribe.ts';
import { type Due, digestEmail } from './compose.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM = Deno.env.get('DIGEST_FROM') ?? 'The SCI Club <hello@thesciclub.com>';
const SITE = Deno.env.get('SITE_URL') ?? 'https://thesciclub.com';

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!RESEND_API_KEY) {
    console.error('admin-digest: RESEND_API_KEY is not set');
    return reply(500, { error: 'not configured' });
  }

  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    'Content-Type': 'application/json',
  };
  if (!SERVICE_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${SERVICE_KEY}`;
  const dueResponse = await fetch(`${SUPABASE_URL}/rest/v1/rpc/admin_digest_due`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ p_secret: request.headers.get('x-digest-secret') ?? '' }),
  });
  if (!dueResponse.ok) {
    if (dueResponse.status === 401 || dueResponse.status === 403) {
      return reply(401, { error: 'not the digest' });
    }
    console.error('admin-digest: admin_digest_due failed', dueResponse.status);
    return reply(502, { error: 'could not read what is due' });
  }
  const due = (await dueResponse.json()) as Due;
  const email = digestEmail(due, SITE);
  if (!email || !due.recipients.length) return reply(200, { sent: 0 });

  let sent = 0;
  for (const to of due.recipients) {
    const sendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: [to],
        subject: email.subject,
        text: email.text,
        headers: unsubscribeHeaders(settingsUrl(SITE)),
      }),
    });
    if (sendResponse.ok) sent += 1;
    else
      console.error('admin-digest: Resend refused', sendResponse.status, await sendResponse.text());
  }
  return reply(200, { sent });
});
