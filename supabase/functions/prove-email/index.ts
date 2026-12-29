/**
 * prove-email: a member who joined with an unproven address confirms it from
 * Me (the owner, 2026-11-04; 20261104110000).
 *
 * `POST { send: true, link: true }` with the caller's JWT emails their own
 * address a link (the owner, 2026-12-08; 20261208160000); `{ send: true }`
 * alone a code, which `{ code }` confirms; `{ change }` swaps in a new
 * address. The rules are in handler.ts.
 *
 * Secrets, shared with send-invite: RESEND_API_KEY and INVITE_FROM. SUPABASE_URL,
 * SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { CORS, callerId, corsReply, serviceRpc } from '../_shared/service.ts';
import { SITE_URL } from './compose.ts';
import { type Deps, proveEmail } from './handler.ts';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const INVITE_FROM = Deno.env.get('INVITE_FROM') ?? '';
const SITE = (Deno.env.get('SITE_URL') ?? SITE_URL).replace(/\/+$/, '');

async function rpc(name: string, body: Record<string, unknown>): Promise<unknown> {
  const response = await serviceRpc(name, body);
  if (!response.ok) {
    console.error(`prove-email: ${name} failed`, response.status);
    return null;
  }
  return response.json();
}

const deps: Deps = {
  callerId,
  async start(account, codeHash, link, shortHash) {
    if (shortHash) {
      const address = await rpc('start_paired_email_proof', {
        p_account: account,
        p_link_hash: codeHash,
        p_short_hash: shortHash,
      });
      return typeof address === 'string' ? address : null;
    }
    const address = await rpc('start_email_proof', {
      p_account: account,
      p_code_hash: codeHash,
      p_link: link,
    });
    return typeof address === 'string' ? address : null;
  },
  async change(account, address) {
    const answer = await rpc('change_unproven_email', { p_account: account, p_address: address });
    return typeof answer === 'string' ? answer : 'failed';
  },
  async finish(account, codeHash) {
    return (
      (await rpc('finish_paired_email_proof', { p_account: account, p_short_hash: codeHash })) ===
      true
    );
  },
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
    if (!response.ok) console.error('prove-email: Resend refused', response.status);
    return response.ok;
  },
  newCode() {
    const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
    return String(value % 1_000_000).padStart(6, '0');
  },
  newToken() {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  },
  siteUrl: SITE,
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return corsReply(405, { error: 'POST only' });
  if (!RESEND_API_KEY || !INVITE_FROM) {
    console.error('prove-email: RESEND_API_KEY or INVITE_FROM is not set');
    return corsReply(500, { error: 'not configured' });
  }
  const payload: unknown = await request.json().catch(() => null);
  const result = await proveEmail(request.headers.get('Authorization'), payload, deps);
  return corsReply(result.status, result.body);
});
