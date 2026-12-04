/**
 * A member's notifications by email (20261202160000, the owner, 2026-12-02):
 * right away while no device can notify them ('instant'), and the morning
 * roundup of what is still unread ('roundup'). notification_emails returns
 * the bell rows as the member's own bell words them (my_notifications), and
 * these are the bell's sentences (notificationSentence in
 * src/lib/notifications.ts) for the kinds emailed. Who, how many and where,
 * with a link; never the words of a message or post.
 */

import { cancelledTitle, eventChangePhrase } from '../_shared/event-change.ts';
import { settingsUrl, unsubscribeHeaders } from '../_shared/unsubscribe.ts';

export interface NotificationItem {
  kind: string;
  count: number;
  actor: string | null;
  place: string | null;
  detail: string | null;
  /** In the app: "/chat/t/<id>?message=<id>". */
  url: string | null;
  at: string;
}

export interface DueNotifications {
  email: string;
  name: string | null;
  which: 'instant' | 'roundup';
  items: NotificationItem[];
}

export interface NotificationEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** List-Unsubscribe, for the mail app's own button. */
  headers: Record<string, string>;
}

/** A name as written, or null when there is none. */
function named(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/** In quotes, and short: a topic's title inside a sentence. */
function quoted(place: string | null): string {
  const p = named(place);
  if (!p) return 'a post';
  return `“${p.length > 60 ? `${p.slice(0, 59).trimEnd()}…` : p}”`;
}

/** As the bell says it. */
export function notificationLine(item: NotificationItem): string {
  const name = named(item.actor) ?? 'A member';
  const group = named(item.place) ?? 'a group';
  switch (item.kind) {
    case 'direct':
      return item.count > 1 ? `${item.count} messages from ${name}` : `Message from ${name}`;
    case 'group':
      return item.count > 1
        ? `${item.count} new messages in ${group}`
        : `${name} wrote in ${group}`;
    case 'mention':
      return `${name} mentioned you in ${quoted(item.place)}`;
    case 'reply':
      return item.count > 1
        ? `${item.count} new replies to your post ${quoted(item.place)}`
        : `${name} replied to your post ${quoted(item.place)}`;
    case 'reply_participant':
      return item.count > 1
        ? `${item.count} new replies in ${quoted(item.place)}`
        : `${name} replied in ${quoted(item.place)}`;
    case 'group_add':
      return `${name} added you to ${group}`;
    case 'important':
      return item.detail === 'reminder'
        ? `Reminder: ${name}’s message in ${group} is Important`
        : `${name}’s message in ${group} is Important`;
    case 'event_changed': {
      const gone = cancelledTitle(item.detail);
      if (gone !== null) {
        return item.count > 1
          ? `${item.count} dates of ${gone} were cancelled`
          : `${gone} was cancelled`;
      }
      const dates = item.count > 1 ? ` (${item.count} dates)` : '';
      return `${named(item.place) ?? 'An event you said you’d go to'}: ${eventChangePhrase(item.detail)}${dates}`;
    }
    default:
      return 'Something new for you in The SCI Club';
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const LINK = 'color:#1a3a6b;text-decoration:underline';

/**
 * The subject says what is waiting when it is one thing, roundup or not (the
 * owner, 2026-12-04: "Instead of saying morning round up in the title, say You
 * have a message from Wojtek in The SCI Club ... If there are multiple
 * notifications, then say morning round up").
 */
export function notificationSubject(due: Pick<DueNotifications, 'which' | 'items'>): string {
  const [only] = due.items;
  if (due.items.length === 1 && only) {
    if (only.kind === 'direct') {
      const name = named(only.actor) ?? 'a member';
      const what = only.count > 1 ? `${only.count} messages` : 'a message';
      return `You have ${what} from ${name} in The SCI Club`;
    }
    return notificationLine(only);
  }
  return due.which === 'roundup'
    ? `Your morning roundup: ${due.items.length} things waiting in The SCI Club`
    : `${due.items.length} new things in The SCI Club`;
}

export function notificationEmail(due: DueNotifications, site: string): NotificationEmail {
  const base = site.replace(/\/+$/, '');
  const first = due.name?.trim().split(/\s+/)[0] ?? '';
  const hello = first ? `Hi ${first},` : 'Hi,';
  const lines = due.items.map((item) => ({
    line: notificationLine(item),
    url: `${base}${item.url ?? '/notifications'}`,
  }));
  const one = lines.length === 1 ? lines[0] : undefined;
  const roundup = due.which === 'roundup';
  const all = `${base}/notifications`;
  const settings = settingsUrl(base);

  const intro = roundup
    ? 'Here’s what’s waiting for you in The SCI Club:'
    : one
      ? 'You have something new in The SCI Club:'
      : `You have ${lines.length} new things in The SCI Club:`;
  // The cap is for messages and mentions; an event's change or an Important
  // message goes regardless (20261202160000).
  const capped = due.items.some((i) => ['direct', 'group', 'mention'].includes(i.kind));
  const why = roundup
    ? 'This roundup lists what you haven’t opened yet. You’re emailed about each thing only once.'
    : `You’re getting this because notifications are off on all your devices. To be notified right away, turn them on in Me › Settings.${
        capped
          ? ' We send at most two of these emails a day; anything after that arrives in your morning roundup.'
          : ''
      }`;
  const subject = notificationSubject(due);

  const text = [
    hello,
    '',
    intro,
    '',
    ...lines.map((l) => `- ${l.line}\n  ${l.url}`),
    '',
    `See what’s new: ${all}`,
    '',
    why,
    `Unsubscribe or choose which emails you get: ${settings}`,
    '',
    'The SCI Club',
  ].join('\n');

  const list = one
    ? `<p style="font-size:16px"><a href="${escapeHtml(one.url)}" style="${LINK}">${escapeHtml(one.line)}</a></p>`
    : `<ul style="padding-left:20px">
${lines.map((l) => `<li style="margin:0 0 12px"><a href="${escapeHtml(l.url)}" style="${LINK}">${escapeHtml(l.line)}</a></li>`).join('\n')}
</ul>`;
  const html = `<p>${escapeHtml(hello)}</p>
<p>${escapeHtml(intro)}</p>
${list}
<p><a href="${escapeHtml(all)}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#1a3a6b;color:#ffffff;text-decoration:none;font-weight:600">See what’s new</a></p>
<p style="color:#4b5563;font-size:14px">${escapeHtml(why)}</p>
<p style="font-size:15px"><a href="${escapeHtml(settings)}" style="${LINK}">Unsubscribe or choose which emails you get</a></p>
<p>The SCI Club</p>`;

  return { to: due.email, subject, text, html, headers: unsubscribeHeaders(settings) };
}
