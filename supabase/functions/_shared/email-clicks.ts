/**
 * Clicks on the links in the club's emails (the owner, 2026-12-03;
 * 20261203110000). Each email gets a code of its own; every link in it to the
 * club carries it as ?ref=, which the site and the app already report
 * (src/lib/share-refs.ts → share_link_opened), and the send is kept in
 * email_sends with Resend's id, so a member's page can say which email was
 * clicked and what followed.
 *
 * Not on the links that only stop or set emails (/stop/, the settings tab):
 * a click there is not interest.
 */

/** 12 hex characters, as a share link's ref (share-refs.ts REF). */
export function newEmailCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A link worth counting: the club's own pages, not the stop or settings ones. */
function counted(path: string): boolean {
  return !/^\/(stop\/|me\?tab=settings|auth\/)/.test(path);
}

/** One address with the code added, before any #. `amp` is how a query's & is written. */
function withCode(url: string, code: string, amp: string): string {
  const hash = url.indexOf('#');
  const base = hash === -1 ? url : url.slice(0, hash);
  const rest = hash === -1 ? '' : url.slice(hash);
  if (/[?&;]ref=/.test(base)) return url;
  return `${base}${base.includes('?') ? amp : '?'}ref=${code}${rest}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every link to `site` in the email, with the code. In the HTML only the
 * addresses in href="…" (the text a reader sees stays as written); in the
 * plain text every address, as that is all a link there is.
 */
export function tagLinks<T extends { html?: string; text?: string }>(
  email: T,
  site: string,
  code: string,
): T {
  const root = site.replace(/\/+$/, '');
  const address = `${escapeRegExp(root)}(/[^\\s"'<>)]*)?`;
  const html = email.html?.replace(
    new RegExp(`href="(${address})"`, 'g'),
    (whole, url: string, path: string | undefined) =>
      counted(path ?? '/') ? `href="${withCode(url, code, '&amp;')}"` : whole,
  );
  const text = email.text?.replace(
    new RegExp(address, 'g'),
    (url: string, path: string | undefined) => {
      // A sentence's full stop after an address is not part of it.
      const stop = /[.,;:!?]+$/.exec(url)?.[0] ?? '';
      const bare = stop ? url.slice(0, -stop.length) : url;
      return counted(path ?? '/') ? `${withCode(bare, code, '&')}${stop}` : url;
    },
  );
  return {
    ...email,
    ...(html === undefined ? {} : { html }),
    ...(text === undefined ? {} : { text }),
  };
}

async function hashOf(address: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(address.trim().toLowerCase()),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface EmailSend {
  code: string;
  kind: string;
  subject: string | null;
  to: string | null;
  /** Resend's id, from its answer. */
  messageId: string | null;
}

/** Keeps the send. A failure is logged: the email has gone either way. */
export async function recordEmailSend(
  supabaseUrl: string,
  serviceKey: string,
  send: EmailSend,
): Promise<void> {
  const headers: Record<string, string> = {
    apikey: serviceKey,
    'Content-Type': 'application/json',
    Prefer: 'return=minimal',
  };
  if (!serviceKey.startsWith('sb_')) headers.Authorization = `Bearer ${serviceKey}`;
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/email_sends`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        code: send.code,
        kind: send.kind,
        subject: send.subject?.slice(0, 200) ?? null,
        address_hash: send.to ? await hashOf(send.to) : null,
        message_id: send.messageId,
      }),
    });
    if (!response.ok) console.error('email_sends: not kept', response.status);
  } catch (e) {
    console.error('email_sends: not kept', e);
  }
}

/** Resend's id from its answer to a send, or null. */
export async function resendId(response: Response): Promise<string | null> {
  try {
    const body = (await response.clone().json()) as { id?: unknown };
    return typeof body.id === 'string' ? body.id : null;
  } catch {
    return null;
  }
}

/**
 * Sends one email through Resend with its links tagged, and keeps the send.
 * `body` is Resend's: from, to, subject, html, text, headers.
 */
export async function sendTrackedEmail(
  opts: { apiKey: string; supabaseUrl: string; serviceKey: string; site: string; kind: string },
  body: { to: string | string[]; subject: string; html?: string; text?: string } & Record<
    string,
    unknown
  >,
): Promise<Response> {
  const code = newEmailCode();
  const tagged = tagLinks(body, opts.site, code);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(tagged),
  });
  if (response.ok) {
    const to = Array.isArray(body.to) ? (body.to[0] ?? null) : body.to;
    await recordEmailSend(opts.supabaseUrl, opts.serviceKey, {
      code,
      kind: opts.kind,
      subject: body.subject,
      to,
      messageId: await resendId(response),
    });
  }
  return response;
}
