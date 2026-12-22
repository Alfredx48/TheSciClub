import { isSport, type SportId } from './sports';

/** A sport's page is this page with `?sport=` in its address, so one file serves them all. */
export function hrefOf(sport: SportId | null, part = ''): string {
  return `./${sport ? `?sport=${sport}` : ''}${part}`;
}

export const sportInAddress = (): SportId | null => {
  const value = new URLSearchParams(window.location.search).get('sport');
  return isSport(value) ? value : null;
};

/** Puts a page in the address. Anything else in the address stays as it is. */
export function putInAddress(sport: SportId | null, part = '') {
  const address = new URL(window.location.href);
  if (sport) address.searchParams.set('sport', sport);
  else address.searchParams.delete('sport');
  address.hash = part;
  window.history.pushState(null, '', address);
}
