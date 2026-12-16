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
  /** The text's short code (20261215110000). */
  link?: string | null;
  /**
   * Every way the member comes knows /t/<code> (20261216110000): the website,
   * or a store app built after it. Else /notifications?t=<code>.
   */
  short_link?: boolean | null;
}

/** Lines shown before "and N more". */
const SHOWN = 2;

/** Curly quotes, apostrophes and the ellipsis as plain characters. */
export function plain(text: string): string {
  return text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...');
}

/**
 * The short link, without "https://" (phones make "thesciclub.com/..." a
 * link as they find it, and every character counts); the whole address when
 * there is no code.
 */
function linkTo(due: DueText, base: string, path: string): string {
  if (!due.link) return `${base}${path}`;
  const host = base.replace(/^https?:\/\//, '');
  // /notifications otherwise: a store app from before /t/ opens its
  // notifications and ignores the code, rather than "Page not found".
  return due.short_link ? `${host}/t/${due.link}` : `${host}/notifications?t=${due.link}`;
}

/** A post's title in a text: 50 characters, not the bell's 60, to fit one text. */
const TITLE = 50;

function shortTitles(item: NotificationItem): NotificationItem {
  const place = item.place?.trim() ?? '';
  return place.length > TITLE
    ? { ...item, place: `${place.slice(0, TITLE - 1).trimEnd()}…` }
    : item;
}

export function notificationText(due: DueText, site: string): string {
  const base = site.replace(/\/+$/, '');
  const items = due.items.map(shortTitles);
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
