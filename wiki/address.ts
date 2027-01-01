import { campOf } from './camps';
import { type GameSlug, gameOf } from './games';
import { type FunderId, isFunder, isNeed, type NeedId } from './grants';
import { itemName, typeNamed } from './guides';
import { handcycleOf, isStyle, type StyleId } from './handcycles';
import { type LanguageId, languageIn } from './languages/languages';
import { languageNow } from './languages/words';
import { makerOf } from './organization';
import { HANDCYCLING_ONLY, isOpen, isSport, type SportId } from './sports';

/** A page of the wiki, as it is written in the address. `org=able-bodied` is at /org/able-bodied. */
export type Page =
  | ''
  /** The front page, its map showing one sport, the makers or who gives grants. */
  | `map=${SportId | 'makers' | 'grants'}`
  /** A sport of the map, or one of those it is made of, such as wheelchair basketball. */
  | `sport=${SportId | GameSlug}`
  | `grants=${NeedId | ''}`
  | `grant=${FunderId}`
  | `camp=${string}`
  | `camps=${SportId | ''}`
  | `org=${string}`
  | `handcycles=${StyleId}`
  | `handcycle=${string}`
  /** One type of equipment, or, with none named, all of it. */
  | `equipment=${string}`
  | `item=${string}`
  | 'makers='
  | `maker=${string}`;

const KEYS = [
  'map',
  'sport',
  'grants',
  'grant',
  'camp',
  'camps',
  'org',
  'handcycles',
  'handcycle',
  'equipment',
  'item',
  'makers',
  'maker',
] as const;

const pathOf = (page: Page): string => `/${page.replace('=', '/').replace(/\/$/, '')}`;

/** Its address in the language being read, or in another: /org/borp, /fr/org/borp. */
export const hrefOf = (page: Page, part = '', language: LanguageId = languageNow()): string =>
  `${language === 'en' ? '' : `/${language}`}${pathOf(page)}${part}`;

/** What is asked for, as `?org=…` or, since 2026-12-22, `/org/…`: links to the first kind were sent out. */
function askedFor({ pathname, search }: Pick<Location, 'pathname' | 'search'>): URLSearchParams {
  const [, key = '', value = ''] = languageIn(pathname).rest.split('/');
  return KEYS.some((one) => one === key)
    ? new URLSearchParams([[key, value]])
    : new URLSearchParams(search);
}

/** The page in the address, or the front page where it names none that exists. */
export function pageInAddress(
  address: Pick<Location, 'pathname' | 'search'> = window.location,
): Page {
  const asked = askedFor(address);
  const onMap = asked.get('map');
  if ((isSport(onMap) && isOpen(onMap)) || onMap === 'makers' || onMap === 'grants')
    return `map=${onMap}`;
  const sport = asked.get('sport');
  if (isSport(sport) && isOpen(sport)) return `sport=${sport}`;
  const game = gameOf(sport);
  if (game && isOpen(game.sport)) return `sport=${game.slug}`;
  const funder = asked.get('grant');
  if (isFunder(funder)) return `grant=${funder}`;
  const camp = asked.get('camp');
  if (camp !== null && campOf(camp)) return `camp=${camp}`;
  const campsFor = asked.get('camps');
  if (campsFor !== null) return `camps=${isSport(campsFor) ? campsFor : ''}`;
  const organization = asked.get('org');
  // Whether there is one of this name is seen when it is brought (bring.ts).
  if (organization) return `org=${organization}`;
  const handcycle = asked.get('handcycle');
  if (handcycle !== null && handcycleOf(handcycle)) return `handcycle=${handcycle}`;
  const style = asked.get('handcycles') ?? handcycle;
  if (style !== null) return isStyle(style) ? `handcycles=${style}` : 'sport=cycling';
  const type = typeNamed(asked.get('equipment') ?? '');
  if (type && isOpen(type.sport)) return `equipment=${type.slug}`;
  if (asked.has('equipment')) return HANDCYCLING_ONLY ? 'sport=cycling' : 'equipment=';
  const item = asked.get('item');
  if (item !== null && itemName(item)) return `item=${item}`;
  const maker = asked.get('maker');
  if (maker !== null && makerOf(maker)) return `maker=${maker}`;
  if (maker !== null || asked.has('makers')) return 'makers=';
  const need = asked.get('grants');
  if (isNeed(need)) return `grants=${need}`;
  return asked.has('grants') || asked.has('grant') ? 'grants=' : '';
}

/** Puts a page in the address. */
export function putInAddress(page: Page, part = '') {
  window.history.pushState(null, '', hrefOf(page, part));
}
