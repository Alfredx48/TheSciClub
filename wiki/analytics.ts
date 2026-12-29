/**
 * Google Analytics, as on the old wiki, whose numbers it carries on. It counts pages opened inside
 * the wiki by itself. Only at the wiki's own address: not on the test address, nor while it is built.
 */
const HOME = 'wiki.ablebodied.org';
const ID = 'G-PNJ7M6LKPH';
const OFF = `ga-disable-${ID}` as const;

/** Where the law wants a yes before anything is kept on somebody's device: there it asks first. */
const ASKS_FIRST =
  /^(?:Europe\/|Arctic\/|Atlantic\/(?:Azores|Canary|Faeroe|Faroe|Jan_Mayen|Madeira|Reykjavik)$|Asia\/(?:Famagusta|Nicosia)$|Africa\/Ceuta$)/;

export type Answer = 'yes' | 'no';

/** Whether to ask somebody in this time zone, or in one that is not known. */
export const asksIn = (zone: string | undefined): boolean =>
  zone === undefined || ASKS_FIRST.test(zone);

export const isCounted = (host: string, zone: string | undefined, answer: Answer | null): boolean =>
  host === HOME && (!asksIn(zone) || answer === 'yes');

const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone as string | undefined;

const KEPT = 'wiki-count-visits';
/** What was answered on this visit, where the browser keeps nothing. */
let now: Answer | null = null;
function answered(): Answer | null {
  try {
    const kept = localStorage.getItem(KEPT);
    return kept === 'yes' || kept === 'no' ? kept : now;
  } catch {
    return now;
  }
}

/** The question on the page: not for this visitor, open, or answered. */
export type Question = 'none' | 'open' | 'answered';
let again = false;
const listeners = new Set<() => void>();
export function onQuestion(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function question(): Question {
  if (!asksIn(zoneHere())) return 'none';
  return again || answered() === null ? 'open' : 'answered';
}
export function askAgain() {
  again = true;
  for (const listener of listeners) listener();
}
export function answer(to: Answer) {
  now = to;
  again = false;
  try {
    localStorage.setItem(KEPT, to);
  } catch {
    // It is asked again on the next visit.
  }
  if (to === 'yes') startAnalytics();
  else stopAnalytics();
  for (const listener of listeners) listener();
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    /** Google's own switch: while it is true, nothing is sent. */
    [OFF]?: boolean;
  }
}

/** After a yes is taken back: nothing more is sent, and its cookies go. */
function stopAnalytics() {
  window[OFF] = true;
  for (const name of ['_ga', `_ga_${ID.slice(2)}`]) {
    const gone = `${name}=; path=/; max-age=0; domain=.ablebodied.org`;
    // biome-ignore lint/suspicious/noDocumentCookie: Safari has no cookieStore before 18.4
    document.cookie = gone;
  }
}

let started = false;
export function startAnalytics() {
  if (!isCounted(window.location.hostname, zoneHere(), answered())) return;
  window[OFF] = false;
  if (started) return;
  started = true;
  window.dataLayer ??= [];
  const { dataLayer } = window;
  // Google's script reads only what is pushed as a function's own `arguments`.
  function gtag(..._: unknown[]) {
    // biome-ignore lint/complexity/noArguments: see above
    dataLayer.push(arguments); // eslint-disable-line prefer-rest-params
  }
  gtag('js', new Date());
  // It counts visits, and gives nothing to advertising.
  gtag('config', ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${ID}`;
  document.head.append(script);
}
