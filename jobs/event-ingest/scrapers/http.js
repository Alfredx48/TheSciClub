/**
 * Fetching for the scrapers added 2026-10-20, as the club's import says who
 * it is. Several of these sites (SiteGround, mod_security, Cloudflare) refuse
 * a browser-looking agent that lacks a browser's other headers, and accept
 * this one.
 */

export const USER_AGENT = 'thesciclub-event-ingest/1.0 (+https://www.thesciclub.com)';

export async function fetchText(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30000),
  });
  checkAnswer(res, url);
  return readPage(res, url);
}

let lastPage = null;

/**
 * A page's text, kept as the last page read so a feed that cannot be read can
 * show how its page began. SiteGround's bot check is a page too, sent to
 * GitHub's servers now and then in place of the real one (thecil.org and
 * naturetrack.org, 2026-12-08 and 2026-12-15): that is a site that did not
 * load, not one whose markup changed.
 */
export async function readPage(res, url) {
  const text = await res.text();
  lastPage = { url, text };
  if (isBotCheck(text)) {
    throw new SiteDidNotLoad(`${url} answered with SiteGround's bot check, not the page.`);
  }
  return text;
}

/** SiteGround's bot check: a short page that sends the browser on to /.well-known/sgcaptcha/. */
export function isBotCheck(text) {
  return /\/\.well-known\/sgcaptcha\b/i.test(text.slice(0, 5000));
}

/** The last page read, and forgetting it before the next feed. */
export const lastPageRead = () => lastPage;
export const forgetLastPage = () => {
  lastPage = null;
};

/** How a page begins, on one line: for the run's log, when it could not be read. */
export function pageSample(text, length = 300) {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > length ? `${line.slice(0, length).trimEnd()}…` : line;
}

/** A site that did not answer, or answered with its own error: it may be back tomorrow. */
export class SiteDidNotLoad extends Error {}

/** Throws for a refused page; a 5xx or 429 as SiteDidNotLoad, a 404 or 403 as a real failure. */
export function checkAnswer(res, url) {
  if (res.ok) return;
  const message = `${url} answered ${res.status}.`;
  throw res.status >= 500 || res.status === 429 ? new SiteDidNotLoad(message) : new Error(message);
}

/** True when the page never loaded (no answer, timed out, server error), not when it was unreadable. */
export function didNotLoad(error) {
  return (
    error instanceof SiteDidNotLoad ||
    error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' ||
    (error instanceof TypeError && error.message === 'fetch failed')
  );
}

export async function fetchJson(url, init = {}) {
  return JSON.parse(await fetchText(url, init));
}

/** Today in a zone, as YYYY-MM-DD. */
export function dayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}

/** The day `days` after a YYYY-MM-DD. */
export function addDays(day, days) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** A feed option that is a pattern, as a case-blind RegExp, or null. */
export function patternOption(options, key) {
  const value = options?.[key];
  return typeof value === 'string' && value !== '' ? new RegExp(value, 'i') : null;
}

/** "Venue, 1 Main St, Town, ST 12345", skipping what is missing. */
export function joinPlace(...parts) {
  return parts
    .map((part) => (typeof part === 'string' ? part.replace(/\s+/g, ' ').trim() : ''))
    .filter(Boolean)
    .join(', ');
}
