/**
 * An event's change, emailed to a guest outside the club (20261202120000):
 * who answered from the public page or an invitation email, and so has no
 * app to hear it in. One email for each change, as event_change_emails
 * returns them, saying what changed and the event as it is now.
 */

import { eventChangePhrase } from '../_shared/event-change.ts';
import { stopUrl, unsubscribeHeaders } from '../_shared/unsubscribe.ts';

export interface DueChange {
  email: string;
  name: string | null;
  title: string;
  /** "Thursday, October 30 at 7:00 pm", or "…, all day". */
  starts: string;
  /** The venue and city, "Online", or null when the event names none. */
  place: string | null;
  /** The public page's path, "/e/<id>"; null when it opens only for its guests. */
  url: string | null;
  /** "date,time,place", as event_change_detail writes it; null for a cancellation alone. */
  detail: string | null;
  cancelled: boolean;
  /** How many dates of a repeating event it was. */
  dates: number;
  /** Their address's one-tap stop (20261202140000). */
  stop_id: string;
}

export interface ChangeEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** List-Unsubscribe, for the mail app's own button. */
  headers: Record<string, string>;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function eventChangeEmail(due: DueChange, site: string): ChangeEmail {
  const first = due.name?.trim().split(/\s+/)[0] ?? '';
  const hello = first ? `Hi ${first},` : 'Hi,';
  const link = due.url ? `${site}${due.url}` : null;
  const many = due.dates > 1;
  const stop = stopUrl(site, due.stop_id);

  const news = due.cancelled
    ? many
      ? `${due.dates} dates of ${due.title} are cancelled, the first on ${due.starts}.`
      : `${due.title} on ${due.starts} is cancelled.`
    : `${capitalise(eventChangePhrase(due.detail))} for ${due.title}${many ? `, on ${due.dates} dates` : ''}.`;
  // A cancellation keeps its place, so a guest can tell which plan it was.
  const now = due.cancelled
    ? due.place
      ? `Where: ${due.place}`
      : null
    : `${many ? 'The first date' : 'When'}: ${due.starts}${due.place ? `\nWhere: ${due.place}` : ''}`;
  const why = due.cancelled
    ? 'You’re getting this because you said you were going to this event, through The SCI Club.'
    : 'You’re getting this because you RSVP’d to this event through The SCI Club.';

  const text = [
    hello,
    '',
    news,
    ...(now ? ['', now] : []),
    ...(link ? ['', `See the event: ${link}`] : []),
    '',
    why,
    `Unsubscribe: ${stop}`,
    '',
    'The SCI Club',
  ].join('\n');

  const html = `<p>${escapeHtml(hello)}</p>
<p>${escapeHtml(news)}</p>
${now ? `<p>${escapeHtml(now).replace('\n', '<br>')}</p>\n` : ''}${
  link ? `<p><a href="${escapeHtml(link)}">See the event</a></p>\n` : ''
}<p style="color:#6b7280;font-size:13px">${escapeHtml(why)} <a href="${escapeHtml(stop)}">Unsubscribe</a></p>
<p>The SCI Club</p>`;

  return {
    to: due.email,
    subject: `${due.cancelled ? 'Cancelled' : 'Changed'}: ${due.title}`,
    text,
    html,
    headers: unsubscribeHeaders(stop),
  };
}
