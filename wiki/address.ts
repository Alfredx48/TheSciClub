import { type FunderId, isFunder, isNeed, type NeedId } from './grants';
import { isSport, type SportId } from './sports';

/** A page of the wiki, as it is written in the address. One file serves them all. */
export type Page = '' | `sport=${SportId}` | `grants=${NeedId | ''}` | `grant=${FunderId}`;

const KEYS = ['sport', 'grants', 'grant'] as const;

export const hrefOf = (page: Page, part = ''): string => `./${page && `?${page}`}${part}`;

/** The page in the address, or the front page where it names none that exists. */
export function pageInAddress(search = window.location.search): Page {
  const asked = new URLSearchParams(search);
  const sport = asked.get('sport');
  if (isSport(sport)) return `sport=${sport}`;
  const funder = asked.get('grant');
  if (isFunder(funder)) return `grant=${funder}`;
  const need = asked.get('grants');
  if (isNeed(need)) return `grants=${need}`;
  return asked.has('grants') || asked.has('grant') ? 'grants=' : '';
}

/** Puts a page in the address. Anything else in the address stays as it is. */
export function putInAddress(page: Page, part = '') {
  const address = new URL(window.location.href);
  for (const key of KEYS) address.searchParams.delete(key);
  for (const [key, value] of new URLSearchParams(page)) address.searchParams.set(key, value);
  address.hash = part;
  window.history.pushState(null, '', address);
}
