import index from './data/guide-index.json';
import type { Dealer } from './handcycles';
import { HANDCYCLING_ONLY, type SportId } from './sports';
import type { VideoLink } from './video';

/** The guides to the sports besides cycling: types of equipment, how to begin, videos, and where it is from. */

export interface Picture {
  src: string;
  /** Whose it is. */
  from?: string;
  page?: string;
  /** What it shows. */
  alt?: string;
  /** A photo, which fills its place: a product on white is shown whole. */
  fills?: boolean;
}

/** What cards and links need of a type, for every sport. The rest comes with the sport's guide. */
export interface TypeName {
  /** In its address: the sport, then the type. */
  slug: string;
  id: string;
  name: string;
}

export interface Price {
  /** Missing where only the most it costs is known. */
  from?: number;
  to?: number | null;
  currency?: string;
  note?: string;
}

/** A product of a type that has no models of its own here. */
export interface Example {
  name: string;
  maker?: string;
  url?: string;
  price?: number | null;
  /** Its page here, under another sport. */
  item?: string;
  picture?: Picture;
}

export interface EquipmentType {
  id: string;
  group?: string;
  name: string;
  about: string;
  good: string;
  mind: string;
  pros: readonly string[];
  cons: readonly string[];
  suits?: string;
  quad?: { ok: 'yes' | 'with adaptations' | 'with help' | 'no' | 'unclear'; how?: string };
  price?: Price | null;
  examples?: readonly Example[];
  /** Markdown. */
  detail?: string;
  sources?: readonly string[];
  picture?: Picture;
  /** More of people using it. */
  photos?: readonly Picture[];
  videos?: readonly VideoLink[];
  /** The organization whose places all have one, by its id. */
  at?: string;
}

export interface Guide {
  id: SportId;
  updated: string;
  page: {
    lead: string;
    typesHeading: string;
    typesIntro?: string;
    start: readonly string[];
    safety: readonly string[];
  };
  types: readonly EquipmentType[];
  /** Where the page is about several sports. */
  sports?: readonly {
    id: string;
    name: string;
    about: string;
    who?: string;
    how?: string;
    start?: string;
  }[];
  groups?: readonly { id: string; name: string; about?: string }[];
  accessories?: readonly {
    id: string;
    name: string;
    about: string;
    quad?: boolean;
    url?: string;
  }[];
  who?: readonly { who: string; text: string }[];
  detail?: readonly { heading: string; text: string }[];
  videos?: readonly { title: string; by?: string; url: string; about?: string; poster?: string }[];
  links?: readonly { title: string; by?: string; url: string; about?: string }[];
  sources?: readonly { id: string; title: string; by?: string; url: string; gone?: boolean }[];
}

/** One product, which is not a handcycle. What is missing is not known. */
export interface Item {
  slug: string;
  name: string;
  maker: string;
  sport: SportId;
  /** The type's id in the sport's guide. */
  type?: string;
  about?: string;
  price?: string;
  usd?: number;
  checked?: string;
  quad?: boolean;
  /** Who makes it, where the maker has no page here. */
  madeBy?: string;
  /** No longer made. */
  /** The same model in the handcycle guide, by its address there. */
  cycle?: string;
  gone?: boolean;
  specs?: Readonly<Record<string, string>>;
  link?: string;
  pictures?: readonly Picture[];
  /** What to know before asking for it. */
  note?: string;
  videos?: readonly VideoLink[];
  /** What sellers in the United States ask, the cheapest first. */
  dealers?: readonly Dealer[];
  /** Where figures were read that its maker's page does not give. */
  sources?: readonly string[];
}

interface Index {
  /** People at it: by sport, then by type, '' for the sport itself. */
  pictures: Partial<Record<SportId, Record<string, Picture>>>;
  types: Partial<Record<SportId, TypeName[]>>;
  items: Record<string, string>;
}
const INDEX: Index = index;

/** Somebody using it, for a sport or, for one of its types, that type. */
export const inUse = (sport: SportId, type = ''): Picture | undefined =>
  INDEX.pictures[sport]?.[type];
export const typesOf = (sport: SportId): readonly TypeName[] => INDEX.types[sport] ?? [];
export const typeSlug = (sport: SportId, type: string) => `${sport}-${type}`;
/** The sport and the type in an address. */
export function typeNamed(slug: string): (TypeName & { sport: SportId }) | undefined {
  for (const [sport, types] of Object.entries(INDEX.types)) {
    const found = types.find((type) => type.slug === slug);
    if (found) return { ...found, sport: sport as SportId };
  }
  return undefined;
}
export const itemName = (slug: string): string | undefined =>
  HANDCYCLING_ONLY ? undefined : INDEX.items[slug];
export const ITEM_NAMES = HANDCYCLING_ONLY ? [] : Object.entries(INDEX.items);

/** "$3,000 to $6,000", in the currency it is asked in. */
export function priceText({ from, to, currency = 'USD' }: Price): string {
  const money = (amount: number) =>
    amount.toLocaleString('en-US', { style: 'currency', currency, maximumFractionDigits: 0 });
  if (from === undefined) return to ? `Up to ${money(to)}` : '';
  return to && to !== from ? `${money(from)} to ${money(to)}` : money(from);
}
