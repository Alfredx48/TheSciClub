/**
 * claim-number: Welcome back's Text me a code for a number no account signs
 * in with yet, which a member gave on their profile before numbers could sign
 * in (the owner, 2026-12-03; 20261204010000).
 *
 * `POST { phone }` texts a code; `POST { phone, code }` checks it and, when
 * one account takes the number, adds it and answers a one-time sign-in token
 * for the app to use with verifyOtp. The rules are in handler.ts.
 *
 * No JWT: whoever calls it is signed out. Secrets: TWILIO_ACCOUNT_SID,
 * TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID (the Verify service Auth's
 * Phone provider uses), and RESEND_API_KEY and INVITE_FROM, shared with
 * send-invite (without them, as on the test project, no notice is emailed). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are the platform's.
 */

import { claimNumber, type Deps } from './handler.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const TWILIO_ACCOUNT_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_AUTH_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const VERIFY_SERVICE = Deno.env.get('TWILIO_VERIFY_SERVICE_SID') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const INVITE_FROM = Deno.env.get('INVITE_FROM') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

const serviceHeaders: Record<string, string> = {
  apikey: SERVICE_KEY,
  'Content-Type': 'application/json',
};
if (!SERVICE_KEY.startsWith('sb_')) serviceHeaders.Authorization = `Bearer ${SERVICE_KEY}`;

async function rpc(name: string, body: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: serviceHeaders,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    console.error(`claim-number: ${name} failed`, response.status);
    return null;
  }
  return response.json();
}

async function verify(path: string, form: Record<string, string>): Promise<Response> {
  return fetch(`https://verify.twilio.com/v2/Services/${VERIFY_SERVICE}/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(form),
  });
}

const deps: Deps = {
  async maySend(phone) {
    return (await rpc('number_claim_may_send', { p_phone: phone })) === true;
  },
  async sendCode(phone) {
    const response = await verify('Verifications', { To: `+${phone}`, Channel: 'sms' });
    if (!response.ok) console.error('claim-number: Verify refused to send', response.status);
    return response.ok;
  },
  async checkCode(phone, code) {
    const response = await verify('VerificationCheck', { To: `+${phone}`, Code: code });
    // 404: no code waiting (expired, used, or too many tries).
    if (!response.ok) return false;
    return ((await response.json()) as { status?: string }).status === 'approved';
  },
  async claim(phone) {
    const rows = await rpc('claim_number_for_sign_in', { p_phone: phone });
    const row = Array.isArray(rows) ? (rows[0] as { member_id?: string; email?: string }) : null;
    return row?.member_id && row.email ? { memberId: row.member_id, email: row.email } : null;
  },
  async signInToken(email) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ type: 'magiclink', email }),
    });
    if (!response.ok) {
      console.error('claim-number: generate_link failed', response.status);
      return null;
    }
    const body = (await response.json()) as {
      hashed_token?: string;
      properties?: { hashed_token?: string };
    };
    return body.hashed_token ?? body.properties?.hashed_token ?? null;
  },
  async nameToken(phone, token) {
    return (await rpc('name_hand_off_token', { p_hand_off: phone, p_token: token })) === true;
  },
  async sendEmail(to, email) {
    if (!RESEND_API_KEY || !INVITE_FROM) {
      console.error('claim-number: RESEND_API_KEY or INVITE_FROM is not set; no notice sent');
      return false;
    }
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
    if (!response.ok) console.error('claim-number: Resend refused', response.status);
    return response.ok;
  },
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !VERIFY_SERVICE) {
    console.error('claim-number: a Twilio secret is not set');
    return reply(500, { error: 'not configured' });
  }
  const payload: unknown = await request.json().catch(() => null);
  const result = await claimNumber(payload, deps);
  return reply(result.status, result.body);
});
