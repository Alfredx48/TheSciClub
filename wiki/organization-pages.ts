import data from './data/organization-pages.json';
import type { Organization } from './organizations';

export interface Equipment {
  name: string;
  about?: string;
  style?: string;
  eAssist?: 'yes' | 'option';
  /** Only where it is known: nothing is said about the others. */
  quad?: boolean;
  picture?: string;
  /** Its page here, where it is a handcycle that has one. */
  cycle?: string;
}

/** What is known about one of its places, besides what the map needs. */
interface PlaceDetails {
  address?: string;
  phone?: string;
  about?: string;
  link?: string;
  /** Days, or how to reserve, for each program there, in small letters. '' is for the place itself. */
  notes?: Readonly<Record<string, string>>;
}

/** What an organization's page says. What is missing is not known. */
export interface Details {
  about?: readonly string[];
  photos?: readonly { src: string; from: string }[];
  address?: string;
  phone?: string;
  email?: string;
  social?: readonly { name: string; link: string }[];
  /** Their own page about handcycling. */
  cycling?: string;
  offers?: readonly string[];
  cost?: string;
  season?: string;
  /** When the handcycling is, for one that does other things too. */
  cyclingSeason?: string;
  hours?: readonly string[];
  equipment?: readonly Equipment[];
  places?: Readonly<Record<string, PlaceDetails>>;
}

const PAGES = data as unknown as Readonly<Record<string, Details>>;

/** The only reader of data/organization-pages.json, which is loaded with the first page that needs it. */
export const detailsOf = ({ id }: Organization): Details => PAGES[id] ?? {};
