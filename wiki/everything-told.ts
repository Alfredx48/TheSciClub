import calendars from './data/events.json';
import shown from './data/news.json';
import rows from './data/organizations.json';
import type { Calendar } from './events';
import { everyDetailsOf } from './every-details';
import type { Told } from './known';
import type { Row } from './organization';

const CALENDARS = calendars as unknown as Readonly<Record<string, Calendar>>;
const SHOWN = shown as Readonly<Partial<Record<string, readonly string[]>>>;

/** What every organization's page needs, for the build to share out (written-pages.tsx). */
export const EVERYTHING_TOLD: readonly Told[] = (rows as Row[]).map((row) => {
  const calendar = CALENDARS[row.id];
  const posts = SHOWN[row.id];
  return {
    row,
    details: everyDetailsOf(row),
    ...(calendar && { calendar }),
    ...(posts && { posts }),
  };
});
