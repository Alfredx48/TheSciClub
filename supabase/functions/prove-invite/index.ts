/**
 * prove-invite: lets somebody signed in at one address prove an invite that
 * went to another (the owner, 2026-11-02; 20261102040000).
 *
 * `POST { email }` with the caller's JWT emails that address a code, if it has
 * an invite. The answer is the same if it has none. `POST { code }` claims the
 * invite for the caller, answering `{ proved }`. The rules are in handler.ts.
 *
 * Secrets, shared with send-invite: RESEND_API_KEY and INVITE_FROM. SUPABASE_URL,
 * SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { CORS, callerId, corsReply, serviceRpc } from '../_shared/service.ts';
import { type Deps, proveInvite } from './handler.ts';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const INVITE_FROM = Deno.env.get('INVITE_FROM') ?? '';

async function rpc(name: string, body: Record<string, unknown>): Promise<boolean> {
  const response = await serviceRpc(name, body);
  if (!response.ok) {
    console.error(`prove-invite: ${name} failed`, response.status);
    return false;
  }
  return (await response.json()) === true;
}

const deps: Deps = {
  callerId,
  start: (account, email, codeHash) =>
    rpc('start_invite_proof', { p_account: account, p_email: email, p_code_hash: codeHash }),
  finish: (account, codeHash) =>
    rpc('finish_invite_proof', { p_account: account, p_code_hash: codeHash }),
  async sendEmail(to, email) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: INVITE_FROM,
        to: [to],
        subject: email.subject,
        text: email.text,
        html: email.html,
      }),
    });
    if (!response.ok) console.error('prove-invite: Resend refused', response.status);
    return response.ok;
  },
  newCode() {
    const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
    return String(value % 1_000_000).padStart(6, '0');
  },
  now: () => Date.now(),
  wait: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return corsReply(405, { error: 'POST only' });
  if (!RESEND_API_KEY || !INVITE_FROM) {
    console.error('prove-invite: RESEND_API_KEY or INVITE_FROM is not set');
    return corsReply(500, { error: 'not configured' });
  }
  const payload: unknown = await request.json().catch(() => null);
  const result = await proveInvite(request.headers.get('Authorization'), payload, deps);
  return corsReply(result.status, result.body);
});
