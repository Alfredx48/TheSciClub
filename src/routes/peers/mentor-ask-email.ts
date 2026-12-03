/**
 * The email an administrator sends a member to ask them to help build the
 * club's team of mentors, from the administrator's own mail app (the owner,
 * 2026-11-20: "I want it to come from me. Maybe a mailto link. Something I
 * can do on my phone"). The words and the subject are the owner's; only the
 * two first names change. Plain text, as a mailto: link can carry no more, so
 * the link is written out and the mail app links it.
 */

import { answersFrom } from '@/routes/profile/profile-api';
import { progressOf } from '@/routes/profile/questions';

export const MENTOR_ASK_SUBJECT = 'I need your help';
export const ME_TAB_URL = 'https://thesciclub.com/me';

/**
 * Whether the member's profile is complete, as their own Me tab says "Profile
 * complete": every question that applies answered or declined. From
 * admin_member_answered (20261121020000), which says whether each answer is
 * there and never what it is; the same code as the Me tab works out the rest.
 * Once it is, there is nothing to ask and no Create email (the owner,
 * 2026-11-20: "If a user has completed their profile, then remove that button").
 */
export function profileComplete(answered: Record<string, unknown>): boolean {
  const { answers, declined } = answersFrom(answered);
  return progressOf(answers, declined).percent === 100;
}

/** "Lake" from "Lake Thompson". */
export function firstName(displayName: string | null | undefined): string {
  return displayName?.trim().split(/\s+/)[0] ?? '';
}

/** Filled in for each email: the member's first name, the administrator's, the member's link. */
export const FIRST_NAME = '{first name}';
export const MY_NAME = '{my name}';
export const PROFILE_LINK = '{profile link}';

/**
 * The club's own message, as Create email starts with until an administrator
 * saves one (20261203100000). The owner's words of 2026-11-21, for members
 * whose profile is not complete (the only ones offered the button). The link
 * is written out, as a mailto: body can carry no more, and the mail app
 * makes it tappable; it is on its own line, with nothing after it, so no
 * mail app takes a full stop into the link.
 */
export const CLUB_MESSAGE = {
  subject: MENTOR_ASK_SUBJECT,
  body: [
    `Hey ${FIRST_NAME},`,
    '',
    'Thank you for joining the SCI Club. We need your help to build our team of mentors before we launch! You are definitely mentor material, but your profile isn’t finished yet.',
    '',
    'If you could complete your profile, you could really help us out. The last question, “Topics you are happy to talk about,” is particularly important because it helps us send questions from newly injured people to the right “topic experts.” You can complete your profile here:',
    PROFILE_LINK,
    '',
    "Thank you so much for your help. Let's build this club one wheeler at a time.",
    '',
    `Best,\n${MY_NAME}`,
  ].join('\n'),
};

/**
 * A message with its names and link filled in. With no name for the
 * administrator, "Best," before it loses its comma.
 */
export function fillMessage(
  text: string,
  { member, admin, link = ME_TAB_URL }: { member: string; admin: string | null; link?: string },
): string {
  const from = firstName(admin);
  const filled = text
    .split(FIRST_NAME)
    .join(firstName(member) || 'there')
    .split(PROFILE_LINK)
    .join(link);
  return from ? filled.split(MY_NAME).join(from) : filled.replace(/,?\s*\{my name\}/g, '');
}

export function mentorAskBody({
  member,
  admin,
  link = ME_TAB_URL,
}: {
  member: string;
  admin: string | null;
  /** The Me tab, with the administrator's ref (share-refs.ts) when there is one. */
  link?: string;
}): string {
  return fillMessage(CLUB_MESSAGE.body, { member, admin, link });
}

/**
 * The mailto: link. Line breaks go as CRLF (RFC 6068), and everything after
 * the address is percent-encoded, so an "&" or "?" in a name cannot end the
 * body early or start another field.
 */
export function mentorAskMailto({
  to,
  member,
  admin,
  link,
  message = CLUB_MESSAGE,
}: {
  to: string;
  member: string;
  admin: string | null;
  link?: string;
  /** The words, as written on the card (20261203100000); the club's own by default. */
  message?: { subject: string; body: string };
}): string {
  const names = { member, admin, ...(link ? { link } : {}) };
  const body = fillMessage(message.body, names).replace(/\r?\n/g, '\r\n');
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(
    fillMessage(message.subject, names),
  )}&body=${encodeURIComponent(body)}`;
}

/**
 * The sms: link, for a member whose account is a phone number and has no
 * address (2026-12-03): the administrator's own Messages app opens on the
 * message, written and addressed, without the subject. `to` is the number as
 * Auth keeps it, 1 and ten digits. "?&body=" is the one spelling both iPhone
 * and Android read, and the body is percent-encoded, so an "&" in a name
 * cannot end it early.
 */
export function mentorAskSms({
  to,
  member,
  admin,
  link,
  message = CLUB_MESSAGE,
}: {
  to: string;
  member: string;
  admin: string | null;
  link?: string;
  message?: { body: string };
}): string {
  const body = fillMessage(message.body, { member, admin, ...(link ? { link } : {}) });
  return `sms:+${to.replace(/\D/g, '')}?&body=${encodeURIComponent(body)}`;
}

/** Create email waits this long after anybody confirms one sent (the owner, 2026-11-30). */
export const SEND_GAP_MS = 72 * 3600_000;
/** When Create email opens again: 72 hours after the latest Confirm sent, or null. */
export function sentUntil(asks: readonly { sentAt: string | null }[]): number | null {
  let latest: number | null = null;
  for (const ask of asks) {
    const at = ask.sentAt ? Date.parse(ask.sentAt) : Number.NaN;
    if (!Number.isNaN(at) && (latest === null || at > latest)) latest = at;
  }
  return latest === null ? null : latest + SEND_GAP_MS;
}
