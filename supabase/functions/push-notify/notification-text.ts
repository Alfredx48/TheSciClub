/**
 * A member's notifications by text (20261215100000, the owner, 2026-12-15),
 * for a member the club cannot email who said yes to texts: the same rows,
 * at the same times, as notification emails. Worded as the bell words them
 * (notificationLine); who, how many and where, with a link, never the words
 * of a message or post.
 *
 * Plain characters only (no curly quotes or apostrophes), so a text stays in
 * the carriers' basic alphabet: 160 characters a part rather than 70.
 */

import { type NotificationItem, notificationLine } from './notification-email.ts';

export interface DueText {
  /** +1 and ten digits, from sms_consents. */
  phone: string;
  name: string | null;
  which: 'instant' | 'roundup';
  items: NotificationItem[];
  /** The text's short code (20261215110000): thesciclub.com/t/<link>. */
  link?: string | null;
}

/** Lines shown before "and N more". */
const SHOWN = 2;

/** Curly quotes, apostrophes and the ellipsis as plain characters. */
export function plain(text: string): string {
  return text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...');
}

/**
 * The short link, without "https://" (phones make "thesciclub.com/t/..." a
 * link as they find it, and every character counts); the whole address when
 * there is no code.
 */
function linkTo(due: DueText, base: string, path: string): string {
  return due.link ? `${base.replace(/^https?:\/\//, '')}/t/${due.link}` : `${base}${path}`;
}

export function notificationText(due: DueText, site: string): string {
  const base = site.replace(/\/+$/, '');
  const items = due.items;
  const stop = 'Reply STOP to stop.';
  const only = items.length === 1 ? items[0] : undefined;
  if (only) {
    const link = linkTo(due, base, only.url ?? '/notifications');
    return plain(`The SCI Club: ${notificationLine(only)}. ${link} ${stop}`);
  }
  const shown = items.slice(0, SHOWN).map(notificationLine).join('; ');
  const more = items.length > SHOWN ? `, and ${items.length - SHOWN} more` : '';
  const opening =
    due.which === 'roundup'
      ? `${items.length} things waiting for you`
      : `${items.length} new things for you`;
  return plain(
    `The SCI Club: ${opening}: ${shown}${more}. ${linkTo(due, base, '/notifications')} ${stop}`,
  );
}
