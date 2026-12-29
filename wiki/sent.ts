import data from './data/sent.json';
import type { Organization } from './organization';
import type { Photo } from './photos';
import type { SportId } from './sports';

/** A photo somebody sent through the form, after it was approved. */
export interface SentPhoto {
  id?: string;
  src: string;
  width: number;
  height: number;
  description?: string;
  credit?: string;
  /** The handcycle it shows, by the name it has on the page. */
  item?: string;
  sport?: SportId;
  /** Shown only where a text puts it. */
  inAbout?: boolean;
}

export interface Ride {
  name?: string;
  link?: string;
  note?: string;
}

/** What came through the form about one organization, or anything else with a page, and was approved. */
export interface Sent {
  photos?: readonly SentPhoto[];
  rides?: readonly Ride[];
  /** For its other sports than cycling. The notes are Markdown. */
  bySport?: Readonly<
    Partial<Record<SportId, { equipment?: string; link?: string; notes?: string }>>
  >;
  /** Markdown. */
  about?: string;
}

const SENT = data as unknown as Readonly<Record<string, Sent>>;

/** The only reader of data/sent.json, which the wiki's sent.py writes. */
export const sentFor = ({ id }: Organization): Sent => SENT[id] ?? {};

/** The photos sent of a maker, a handcycle or a piece of equipment, by its id or what it is and its name in the address. */
export const photosSentOf = (key: string): Photo[] =>
  (SENT[key]?.photos ?? [])
    .filter(({ inAbout }) => !inAbout)
    .map(({ src, credit, description }) => ({ src, from: credit, description }));

/** The text sent about a handcycle, a piece of equipment, a grant or a camp, by the same key, and the photos in it. */
export const textSentOf = (
  key: string,
): {
  text: string | undefined;
  photos: readonly SentPhoto[];
} => ({
  text: SENT[key]?.about,
  photos: SENT[key]?.photos ?? [],
});
