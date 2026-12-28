/**
 * Google Analytics, as on the old wiki, whose numbers it carries on. It counts pages opened inside
 * the wiki by itself. Only at the wiki's own address: not on the test address, nor while it is built.
 */
const HOME = 'wiki.ablebodied.org';
const ID = 'G-PNJ7M6LKPH';

/** Where the law wants a yes before anything is kept on somebody's device: there it is not loaded. */
const ASKS_FIRST =
  /^(?:Europe\/|Arctic\/|Atlantic\/(?:Azores|Canary|Faeroe|Faroe|Jan_Mayen|Madeira|Reykjavik)$|Asia\/(?:Famagusta|Nicosia)$|Africa\/Ceuta$)/;

export const isCounted = (host: string, zone: string | undefined): boolean =>
  host === HOME && zone !== undefined && !ASKS_FIRST.test(zone);

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

export function startAnalytics() {
  if (!isCounted(window.location.hostname, Intl.DateTimeFormat().resolvedOptions().timeZone))
    return;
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
