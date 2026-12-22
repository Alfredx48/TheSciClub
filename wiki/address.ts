import { campOf } from './camps';
import { type FunderId, isFunder, isNeed, type NeedId } from './grants';
import { organizationOf } from './organizations';
import { isSport, type SportId } from './sports';

/** A page of the wiki, as it is written in the address. `org=able-bodied` is at /org/able-bodied. */
export type Page =
  | ''
  | `sport=${SportId}`
  | `grants=${NeedId | ''}`
  | `grant=${FunderId}`
  | `camp=${string}`
  | `camps=${SportId | ''}`
  | `org=${string}`;

const KEYS = ['sport', 'grants', 'grant', 'camp', 'camps', 'org'] as const;

const pathOf = (page: Page): string => `/${page.replace('=', '/').replace(/\/$/, '')}`;

export const hrefOf = (page: Page, part = ''): string => `${pathOf(page)}${part}`;

/** What is asked for, as `?org=…` or, since 2026-12-22, `/org/…`: links to the first kind were sent out. */
function askedFor({ pathname, search }: Pick<Location, 'pathname' | 'search'>): URLSearchParams {
  const [, key = '', value = ''] = pathname.split('/');
  return KEYS.some((one) => one === key)
    ? new URLSearchParams([[key, value]])
    : new URLSearchParams(search);
}

/** The page in the address, or the front page where it names none that exists. */
export function pageInAddress(
  address: Pick<Location, 'pathname' | 'search'> = window.location,
): Page {
  const asked = askedFor(address);
  const sport = asked.get('sport');
  if (isSport(sport)) return `sport=${sport}`;
  const funder = asked.get('grant');
  if (isFunder(funder)) return `grant=${funder}`;
  const camp = asked.get('camp');
  if (camp !== null && campOf(camp)) return `camp=${camp}`;
  const campsFor = asked.get('camps');
  if (campsFor !== null) return `camps=${isSport(campsFor) ? campsFor : ''}`;
  const organization = asked.get('org');
  if (organization !== null && organizationOf(organization)) return `org=${organization}`;
  const need = asked.get('grants');
  if (isNeed(need)) return `grants=${need}`;
  return asked.has('grants') || asked.has('grant') ? 'grants=' : '';
}

/** Puts a page in the address. */
export function putInAddress(page: Page, part = '') {
  window.history.pushState(null, '', hrefOf(page, part));
}
