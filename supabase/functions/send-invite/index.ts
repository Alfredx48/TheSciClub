/**
 * send-invite: emails an invite its one-time link, through Resend.
 *
 * `POST { invite_id }` with the caller's JWT. The caller must be the member
 * who made the invite, or an administrator, and the invite must be pending.
 * Each send makes a new token, so the older link stops working. Only the
 * token's sha256 is stored (`invites.token_hash`); the token exists in the
 * email and nowhere else.
 *
 * A client cannot write `token_hash` or `sent_at`, so after checking the
 * caller this uses the service role. The rules are in handler.ts.
 *
 * Secrets (`pnpm exec supabase secrets set`): RESEND_API_KEY and INVITE_FROM
 * (`The SCI Club <invites@thesciclub.com>`), and optionally SITE_URL.
 * SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided
 * by the platform.
 */

import { signedPhotoUrl } from '../_shared/event-invite-email.ts';
import { fromHeader, SITE_URL } from './compose.ts';
import { type Deps, type InviteRow, sendInvite } from './handler.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const INVITE_FROM = Deno.env.get('INVITE_FROM') ?? '';
const SITE = Deno.env.get('SITE_URL') ?? SITE_URL;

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

async function rest<T>(path: string): Promise<T | null> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: serviceHeaders });
  if (!response.ok) return null;
  return (await response.json()) as T;
}

const deps: Deps = {
  async callerId(jwt) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${jwt}` },
    });
    if (!response.ok) return null;
    return ((await response.json()) as { id?: string }).id ?? null;
  },
  async isAdmin(memberId) {
    const rows = await rest<unknown[]>(
      `members?select=id&id=eq.${memberId}&is_admin=eq.true&status=eq.active`,
    );
    return (rows?.length ?? 0) > 0;
  },
  async loadInvite(id) {
    const rows = await rest<InviteRow[]>(
      `invites?select=id,email,status,sent_at,invited_by_member_id,invited_by_organization_id,for_organization_id,invitee_name,message,event_id,open_key&id=eq.${id}`,
    );
    return rows?.[0] ?? null;
  },
  async inviterName(invite) {
    if (invite.invited_by_organization_id) {
      const rows = await rest<{ name: string }[]>(
        `organizations?select=name&id=eq.${invite.invited_by_organization_id}`,
      );
      return rows?.[0]?.name ?? '';
    }
    if (invite.invited_by_member_id) {
      const rows = await rest<{ display_name: string }[]>(
        `members?select=display_name&id=eq.${invite.invited_by_member_id}`,
      );
      return rows?.[0]?.display_name ?? '';
    }
    return '';
  },
  async organizationName(id) {
    const rows = await rest<{ name: string }[]>(`organizations?select=name&id=eq.${id}`);
    return rows?.[0]?.name ?? '';
  },
  async eventFor(id) {
    const rows = await rest<
      {
        title: string;
        start_time: string | null;
        end_time: string | null;
        timezone: string | null;
        all_day: boolean;
        event_format: string | null;
        location: string | null;
        city: string | null;
        description: string | null;
        photo_path: string | null;
        photo_alt: string | null;
        organization_id: string | null;
      }[]
    >(
      `events?select=title,start_time,end_time,timezone,all_day,event_format,location,city,description,photo_path,photo_alt,organization_id&id=eq.${id}`,
    );
    const row = rows?.[0];
    if (!row) return null;
    const place =
      row.event_format === 'online'
        ? 'Online'
        : [row.location, row.city]
            .map((part) => part?.trim())
            .filter(Boolean)
            .join(', ') || null;
    return {
      title: row.title,
      start: row.start_time,
      end: row.end_time,
      timezone: row.timezone,
      allDay: row.all_day,
      place,
      description: row.description,
      imageUrl: await signedPhotoUrl(SUPABASE_URL, serviceHeaders, row.photo_path),
      imageAlt: row.photo_alt,
      organization: row.organization_id
        ? ((
            await rest<{ name: string }[]>(
              `organizations?select=name&id=eq.${row.organization_id}&removed_at=is.null`,
            )
          )?.[0]?.name ?? null)
        : null,
    };
  },
  async saveTokenHash(id, hash) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/invites?id=eq.${id}&status=eq.pending`, {
      method: 'PATCH',
      headers: { ...serviceHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({ token_hash: hash }),
    });
    if (!response.ok) return false;
    return ((await response.json()) as unknown[]).length > 0;
  },
  async markSent(id, at) {
    await fetch(`${SUPABASE_URL}/rest/v1/invites?id=eq.${id}`, {
      method: 'PATCH',
      headers: serviceHeaders,
      body: JSON.stringify({ sent_at: at }),
    });
  },
  async sendEmail(to, email) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromHeader(INVITE_FROM, email.senderName),
        to: [to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        ...(email.headers ? { headers: email.headers } : {}),
      }),
    });
    if (!response.ok) console.error('send-invite: Resend refused', response.status);
    return response.ok;
  },
  async emailStop(email) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/email_stop_for`, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ p_email: email }),
    });
    if (!response.ok) {
      console.error('send-invite: email_stop_for failed', response.status);
      return null;
    }
    const row = ((await response.json()) as { id: string; stopped: boolean }[])[0];
    return row ? { id: row.id, stopped: row.stopped } : null;
  },
  now: () => new Date(),
  newToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
  },
  siteUrl: SITE,
  openPixelUrl: `${SUPABASE_URL}/functions/v1/invite-opened`,
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!RESEND_API_KEY || !INVITE_FROM) {
    console.error('send-invite: RESEND_API_KEY or INVITE_FROM is not set');
    return reply(500, { error: 'not configured' });
  }
  const payload: unknown = await request.json().catch(() => null);
  const result = await sendInvite(request.headers.get('Authorization'), payload, deps);
  return reply(result.status, result.body);
});
