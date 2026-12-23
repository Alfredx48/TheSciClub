import data from './data/sent.json';
import type { Organization } from './organizations';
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
  /** Shown only where the text about the organization puts it. */
  inAbout?: boolean;
}

export interface Ride {
  name?: string;
  link?: string;
  note?: string;
}

/** What came through the form about one organization, and was approved. */
export interface Sent {
  photos?: readonly SentPhoto[];
  rides?: readonly Ride[];
  /** For its other sports than cycling. */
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
  (SENT[key]?.photos ?? []).map(({ src, credit, description }) => ({
    src,
    from: credit,
    description,
  }));
