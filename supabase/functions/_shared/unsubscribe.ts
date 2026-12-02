/**
 * How every email that can be switched off says so (20261202140000, the
 * owner, 2026-12-02): a member's opens Me › Settings, where Email has a
 * switch for each kind; a guest's outside the club opens /stop/<id>, where one
 * tap stops every email to that address that can be stopped. Mail apps show
 * the List-Unsubscribe header as their own Unsubscribe button.
 */

function trimmed(site: string): string {
  return site.replace(/\/+$/, '');
}

/** Me › Settings, for a member. */
export function settingsUrl(site: string): string {
  return `${trimmed(site)}/me?tab=settings`;
}

/** The stop page, for a guest outside the club. */
export function stopUrl(site: string, stopId: string): string {
  return `${trimmed(site)}/stop/${encodeURIComponent(stopId)}`;
}

/** For Resend's `headers`. */
export function unsubscribeHeaders(url: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${url}>` };
}

/** The line under a member's email. */
export function memberUnsubscribeText(url: string): string {
  return `Unsubscribe, or choose which emails you get: ${url}`;
}
