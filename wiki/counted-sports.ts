import type { ActivityId } from './activities';
import { COUNTS } from './counts';
import { isOpen, SPORTS, type SportId } from './sports';

const NONE = { places: 0, organizations: 0 };
export const countsOf = (sport: SportId) => COUNTS.sports.find(({ id }) => id === sport) ?? NONE;

export const countsOfActivity = (activity: ActivityId) =>
  COUNTS.activities.find(({ id }) => id === activity) ?? { organizations: 0, inUsa: 0 };

/** The sports with at least one place to go, most places first: one with none is not offered. */
export const COUNTED_SPORTS = SPORTS.filter(({ id }) => isOpen(id))
  .map((sport) => ({ ...sport, count: countsOf(sport.id).places }))
  .filter(({ count }) => count > 0)
  .toSorted((a, b) => b.count - a.count);
