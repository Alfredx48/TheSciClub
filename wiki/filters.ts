/** What can be asked of an organization besides its sport. 'unknown' keeps those that do not say. */
export type Offer = 'lessons' | 'rentals' | 'events' | 'unknown';
export type Cost = 'free' | 'partly' | 'paid' | 'veterans' | 'help' | 'unknown';

/** Any one of each list will do, and every list that has something has to be met. */
export interface Filters {
  offers: readonly Offer[];
  costs: readonly Cost[];
  /** Ids of EQUIPMENT in organization-filters.ts, or 'unknown'. */
  equipment: readonly string[];
}

export const NO_FILTERS: Filters = { offers: [], costs: [], equipment: [] };

export const howMany = ({ offers, costs, equipment }: Filters): number =>
  offers.length + costs.length + equipment.length;
