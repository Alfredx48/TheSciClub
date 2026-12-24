import data from './data/organization-pages.json';
import europe from './data/organization-pages-europe.json';
import { HANDCYCLES, styleOf } from './handcycles';
import { makerOf, type Organization } from './organizations';
import type { SportId } from './sports';
import type { VideoLink } from './video';

export interface Equipment {
  name: string;
  about?: string;
  style?: string;
  eAssist?: 'yes' | 'option';
  /** Only where it is known: nothing is said about the others. */
  quad?: boolean;
  picture?: string;
  /** What `picture` shows, where the model they have is not known. */
  example?: string;
  /** Its page here, where it is a handcycle that has one. */
  cycle?: string;
  /** Its maker's page here, where the model is not known or has none. */
  maker?: string;
  /** The ids of the places that have it. Left out where it is for all, none where it is not known which. */
  at?: readonly string[];
  /** From an old list, so not told as a place that has one. */
  unsure?: true;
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

interface PagePhoto {
  src: string;
  from: string;
  /** What it shows. */
  description?: string;
  /** The page it was found on. */
  page?: string;
  /** The sport in it, where it shows one. */
  sport?: SportId;
}

export interface SportFact {
  name: string;
  value: string;
  link?: string;
}

export interface SportProgram {
  name: string;
  about?: readonly string[];
  facts?: readonly SportFact[];
  link?: string;
  photos?: readonly PagePhoto[];
}

/** What it has for one sport. */
export interface SportDetails {
  note: string;
  link: string;
  /** More than the note says, which it then takes the place of. */
  about?: readonly string[];
  facts?: readonly SportFact[];
  /** Where a sport is several things, each with its own days and places. */
  programs?: readonly SportProgram[];
}

/** What an organization's page says. What is missing is not known. */
export interface Details {
  about?: readonly string[];
  photos?: readonly PagePhoto[];
  videos?: readonly VideoLink[];
  address?: string;
  phone?: string;
  email?: string;
  /** Their page with a form, or with everybody's number. */
  contact?: string;
  /** Whom to ask for, where their own website names somebody. */
  person?: string;
  social?: readonly { name: string; link: string }[];
  /** What it has for a sport, in a sentence, and its own page about it. */
  sports?: Readonly<Partial<Record<SportId, SportDetails>>>;
  /** Their own page about handcycling. */
  cycling?: string;
  offers?: readonly string[];
  /** What they run that has no place of its own on the map. */
  programs?: readonly { name: string; about: string; link?: string }[];
  /** Good to read before going. */
  links?: readonly { name: string; link: string }[];
  cost?: string;
  /** Equipment they say they have, in a few words. */
  gear?: string;
  season?: string;
  /** When the handcycling is, for one that does other things too. */
  cyclingSeason?: string;
  hours?: readonly string[];
  equipment?: readonly Equipment[];
  places?: Readonly<Record<string, PlaceDetails>>;
}

/** In two files, since one is too large for the tools that check it. */
const PAGES = { ...data, ...europe } as unknown as Readonly<Record<string, Details>>;

/** The only reader of data/organization-pages*.json, which are loaded with the first page that needs it. */
export const detailsOf = ({ id }: Organization): Details => PAGES[id] ?? {};

/** Where only its maker is known, one that the maker sells stands for it, of the same style if there is one. */
export function withExample(item: Equipment): Equipment {
  if (item.picture || !item.maker) return item;
  const theirs = HANDCYCLES.filter(({ maker, picture }) => maker === item.maker && picture);
  const like = theirs.find(({ style }) => styleOf(style).name === item.style) ?? theirs[0];
  return like?.picture ? { ...item, picture: like.picture, example: like.name } : item;
}

/** A handcycle, or a trike, and no wheelchair for trails. What has only a name comes from a list of handcycles. */
export const isForCycling = ({ cycle, style, maker }: Equipment): boolean =>
  Boolean(cycle ?? style) || !maker || (makerOf(maker)?.makes ?? []).includes('Handcycles');
