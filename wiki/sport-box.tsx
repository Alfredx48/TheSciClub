import type { Details } from './organization-pages';
import { PageLink } from './shell';
import { nameThere } from './sport-there';
import { isOpen, SPORTS, type SportId } from './sports';

/** Names that fit two beside each other on a phone. */
const SHORT: Partial<Record<SportId, string>> = {
  snow: 'Snow sports',
  trails: 'Hike, camp',
  court: 'Team, court',
  fitness: 'Fitness',
  surf: 'Surf and ski',
  swimming: 'Swim, dive',
  running: 'Track, racing',
  sailing: 'Sail, boat',
  horses: 'Horses',
};

interface SportBoxProps {
  /** Its name in the address. */
  organization: string;
  sports: readonly SportId[];
  /** Its page tells more of some of them, further down. */
  told: boolean;
  /** What its page says of each. */
  details: Details['sports'];
  /** What it says of itself. */
  about: Details['about'];
}

/** The sports of an organization at a glance, each a link to where its page tells of it, or to the sport's own guide. */
export function SportBox({ organization, sports, told, details, about }: SportBoxProps) {
  const shown = SPORTS.filter(({ id }) => sports.includes(id) && isOpen(id));
  if (shown.length === 0) return null;
  return (
    <nav aria-label="Sports here" className="mt-5 rounded-2xl bg-white/10 px-4 py-2">
      <ul className="grid grid-cols-[auto_auto] gap-x-3 sm:grid-cols-3">
        {shown.map(({ id, icon: Icon }) => (
          <li key={id}>
            <PageLink
              page={told ? `org=${organization}` : `sport=${id}`}
              part={told ? `#${id}` : ''}
              className="flex min-h-11 items-center gap-2 font-bold underline-offset-4 hover:underline"
            >
              <Icon aria-hidden="true" className="h-5.5 w-7 shrink-0 text-gold-hi" />
              <span className="min-w-0 hyphens-auto break-words">
                {SHORT[id] ?? nameThere(id, details?.[id], about)}
              </span>
            </PageLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
