import { dayWords } from './dates';
import { GrantCalendar } from './grant-calendar';
import { Get1Help2, GrantCards } from './grant-cards';
import { GrantFilters, useAbout } from './grant-filters';
import {
  fits,
  GIVERS,
  GRANT_COUNT,
  GRANTS_CHECKED,
  listed,
  type NeedId,
  type State,
} from './grants';
import { HEADING, LINK, PageLink, SUGGEST, WIDTH } from './shell';

const GROUPS: readonly { state: State; name: string }[] = [
  { state: 'open', name: 'Open now' },
  { state: 'next', name: 'Apply by a date' },
  { state: 'always', name: 'Apply any time' },
  { state: 'closed', name: 'Paused, or no dates yet' },
];

/** Every grant we know of: who can have it, and when to apply. */
export function GrantsPage({ day, need }: { day: string; need: NeedId | null }) {
  const [about, setAbout] = useAbout();
  const grants = listed(day, need).filter(({ grant }) => fits(grant, about));
  return (
    <main className={`${WIDTH} pt-6 pb-14 sm:pt-8`}>
      <h1 className="font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        Grant guide
      </h1>
      <p className="mt-3 max-w-[42rem] text-[1.125rem]">
        {GRANT_COUNT} grants from {GIVERS.length} organizations.
      </p>
      <Get1Help2 />
      <PageLink
        page="map=grants"
        part="#map"
        className={`${LINK} mt-3 inline-flex min-h-11 items-center`}
      >
        See grant organizations on the map
      </PageLink>
      <GrantFilters
        need={need}
        about={about}
        onAbout={setAbout}
        found={grants.filter(({ funder }) => !funder.campaign).length}
      />
      {grants.length === 0 && (
        <p className="mt-6 text-[1.0625rem]">No grant fits all of that. Clear a filter.</p>
      )}
      <GrantCalendar grants={grants} day={day} />
      {GROUPS.map(({ state, name }) => {
        const group = grants.filter((one) => one.state === state);
        return (
          group.length > 0 && (
            <section key={state} className="mt-10">
              <h2 className={HEADING}>{name}</h2>
              <GrantCards grants={group} />
            </section>
          )
        );
      })}
      <p className="mt-8 text-ink2">
        Checked {dayWords(GRANTS_CHECKED)}. Dates change, so look on their website too.{' '}
        <a href={`${SUGGEST}?grant`} className={LINK}>
          Add a missing grant
        </a>
      </p>
    </main>
  );
}
