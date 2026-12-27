/**
 * invite-signup: makes a confirmed account for somebody with an invite link, a
 * live code, or an address that may join now, so there is no email to wait
 * for. The rules are in handler.ts.
 *
 * `POST { email, password, token?, code? }`, with no session yet, so deployed
 * with --no-verify-jwt. What guards it is the token, the code or the sign-up rule.
 * `POST { phone, password, text_token }` makes a confirmed account for the
 * number a texted invitation went to (20261206120000).
 *
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { CORS, corsReply, SUPABASE_URL, serviceHeaders, serviceRpc } from '../_shared/service.ts';
import { type Deps, inviteSignup } from './handler.ts';

const deps: Deps = {
  async inviteAddress(token) {
    const response = await serviceRpc('invite_address_for_token', { token });
    if (!response.ok) return null;
    const address: unknown = await response.json();
    return typeof address === 'string' ? address : null;
  },
  async codeAdmits(code) {
    const response = await serviceRpc('qr_code_details', { p_code: code });
    if (!response.ok) return false;
    const rows = (await response.json()) as { admits?: boolean }[];
    return rows[0]?.admits === true;
  },
  async invited(address) {
    const query = `email=eq.${encodeURIComponent(address)}&status=eq.pending&select=id&limit=1`;
    const response = await fetch(`${SUPABASE_URL}/rest/v1/invites?${query}`, {
      headers: serviceHeaders,
    });
    // Unknown is treated as invited: the ordinary sign-up is always safe.
    if (!response.ok) return true;
    return ((await response.json()) as unknown[]).length > 0;
  },
  async mayJoin(address) {
    const response = await serviceRpc('email_may_join_now', { p_address: address });
    return response.ok && (await response.json()) === true;
  },
  async createConfirmedUser(email, password, metadata) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: metadata,
      }),
    });
    if (!response.ok) return null;
    const made = (await response.json()) as { id?: unknown };
    return typeof made.id === 'string' ? made.id : null;
  },
  async noteUnproven(account) {
    const response = await serviceRpc('note_unproven_email', { p_account: account });
    return response.ok && (await response.json()) === true;
  },
  async removeUser(account) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${account}`, {
      method: 'DELETE',
      headers: serviceHeaders,
    });
    if (!response.ok) console.error('invite-signup: could not remove', account, response.status);
  },
  async textInviteNumber(token) {
    const response = await serviceRpc('text_invite_for_token', { p_token: token });
    if (!response.ok) return null;
    const rows = (await response.json()) as { phone?: unknown }[];
    return typeof rows[0]?.phone === 'string' ? rows[0].phone : null;
  },
  async createConfirmedPhoneUser(number, password) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ phone: `+${number}`, password, phone_confirm: true }),
    });
    if (!response.ok) return null;
    const made = (await response.json()) as { id?: unknown };
    return typeof made.id === 'string' ? made.id : null;
  },
  async noteTextedJoin(account) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/note_texted_join`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ p_account: account }),
    });
    return response.ok && (await response.json()) === true;
  },
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (request.method !== 'POST') return corsReply(405, { created: false });
  try {
    return corsReply(200, await inviteSignup(await request.json(), deps));
  } catch (e) {
    console.error('invite-signup failed', e);
    return corsReply(200, { created: false });
  }
});
