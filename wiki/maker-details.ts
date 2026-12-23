import data from './data/maker-details.json';
import type { VideoLink } from './video';

/** What a maker's page says besides what it sells: from its own website. */
export interface MakerDetails {
  about?: readonly string[];
  /** The page the words are based on. */
  aboutFrom?: string;
  founded?: number;
  phone?: string;
  /** Such as when somebody answers. */
  phoneNote?: string;
  email?: string;
  address?: string;
  /** Where its equipment is sold. */
  resellers?: string;
  social?: readonly { name: string; link: string }[];
  videos?: readonly VideoLink[];
}

const DETAILS = data as unknown as Readonly<Record<string, MakerDetails>>;

/** The only reader of data/maker-details.json, which the wiki's maker-deep.py writes. */
export const makerDetailsOf = (slug: string): MakerDetails => DETAILS[slug] ?? {};
