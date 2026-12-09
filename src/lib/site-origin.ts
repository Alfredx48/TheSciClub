import { isNative } from '@/lib/standalone';

/** The club's address, wherever a link made here is opened. */
export const SITE_ORIGIN = 'https://thesciclub.com';

/**
 * The origin for a link somebody else opens: an email, a QR code, a share.
 * In the store app the page's own origin is capacitor://localhost (Android:
 * https://localhost), which means nothing outside it.
 */
export function siteOrigin(): string {
  return isNative() ? SITE_ORIGIN : window.location.origin;
}

/**
 * The origin of a link to the club printed or shared from here: a public
 * event, a check-in code, a calendar entry, an event posted on Home. Always
 * thesciclub.com, which is what a QR code or a message should carry, except
 * on the test site, whose links must open the test site (the owner,
 * 2026-12-08: a copied event link on tests opened live, where that event is
 * not).
 */
export function shareOrigin(): string {
  if (isNative()) return SITE_ORIGIN;
  return window.location.hostname === 'tests.thesciclub.com' ? window.location.origin : SITE_ORIGIN;
}
