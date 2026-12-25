import { clubPath } from '@/components/linked-text';
import { findLinks } from '@/lib/links';

/**
 * Pure URL matching for links to the club's own events and topics
 * (split from club-links.ts so Home can check whether any post carries a club
 * link without pulling events.ts into the initial bundle).
 */
export type ClubLink =
  /** `ref` is the event's id, or its short link (/e/…). */
  | { kind: 'event'; ref: string; href: string }
  | { kind: 'topic'; roomId: string; topicId: string; href: string };

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const EVENT_PATH = new RegExp(`^/events/(${UUID})/?$`, 'i');
/** The link Share sends: thesciclub.com/e/ and its short link or id. */
const PUBLIC_EVENT_PATH = /^\/e\/([a-z0-9][a-z0-9-]{0,62})\/?$/i;
export const IS_UUID = new RegExp(`^${UUID}$`, 'i');
const TOPIC_PATH = new RegExp(`^/chat/rooms/([a-z0-9_-]+)/topics/(${UUID})/?$`, 'i');

export function toClubLink(href: string): ClubLink | null {
  const path = clubPath(href)?.replace(/[?#].*$/, '');
  if (!path) return null;
  const event = EVENT_PATH.exec(path);
  if (event?.[1]) return { kind: 'event', ref: event[1].toLowerCase(), href: path };
  const shared = PUBLIC_EVENT_PATH.exec(path);
  if (shared?.[1]) return { kind: 'event', ref: shared[1].toLowerCase(), href: path };
  const topic = TOPIC_PATH.exec(path);
  if (topic?.[1] && topic[2]) {
    return { kind: 'topic', roomId: topic[1], topicId: topic[2].toLowerCase(), href: path };
  }
  return null;
}

/**
 * The words of a post beside its link to the club's own event or topic, which is drawn as a
 * card: what somebody wrote when they posted an event on Home ("Who it is for, what to
 * bring…"), without the address the card stands for. Null when the link is all there is.
 */
export function wordsBesideClubLink(
  text: string | null | undefined,
  link: ClubLink,
): string | null {
  if (!text) return null;
  const words = text
    .replace(/https?:\/\/[^\s<>"]+/gi, (address) => {
      const found = toClubLink(address.replace(/(?<![.,;:!?)\]])[.,;:!?)\]]+$/, ''));
      return found?.kind === link.kind && found.href === link.href ? '' : address;
    })
    .replace(/(?<![ \t])[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return words === '' ? null : words;
}

/** The first link in the words that is the club's own event or topic. */
export function firstClubLink(text: string | null | undefined): ClubLink | null {
  if (!text) return null;
  for (const piece of findLinks(text)) {
    if (piece.kind !== 'link') continue;
    const found = toClubLink(piece.href);
    if (found) return found;
  }
  return null;
}
