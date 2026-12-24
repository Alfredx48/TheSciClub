/** What can be asked of an organization besides its sport. 'unknown' keeps those that do not say. */
export type Offer = 'lessons' | 'rentals' | 'events' | 'unknown';
export type Cost = 'free' | 'partly' | 'paid' | 'veterans' | 'help' | 'unknown';

/** Any one of each list will do, and every list that has something has to be met. */
export interface Filters {
  offers: readonly Offer[];
  costs: readonly Cost[];
  /** Ids of EQUIPMENT in organization-filters.ts, or 'unknown'. */
  equipment: readonly string[];
  /** Sports clubs and teams are left out. */
  noClubs: boolean;
}

/** The lists that are asked for something. */
export type List = 'offers' | 'costs' | 'equipment';

export const NO_FILTERS: Filters = { offers: [], costs: [], equipment: [], noClubs: false };

/** How much is asked for. */
export const askedFor = ({ offers, costs, equipment }: Filters): number =>
  offers.length + costs.length + equipment.length;

export const howMany = (filters: Filters): number => askedFor(filters) + Number(filters.noClubs);
