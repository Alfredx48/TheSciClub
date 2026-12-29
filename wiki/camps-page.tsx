import { useMemo } from 'react';
import { CampLists } from './camp-cards';
import { CAMPS_BEFORE, CAMPS_CHECKED, campsFrom } from './camps';
import { CampsMap } from './camps-map';
import { dayWords, monthAndYear } from './dates';
import { HEADING, LINK, PageLink, SUGGEST, WIDTH } from './shell';
import { SPORTS, type SportId, sportName } from './sports';

/** Every camp we know of, month by month, for one sport or for all. */
export function CampsPage({ day, sport }: { day: string; sport: SportId | null }) {
  const camps = useMemo(() => campsFrom(day, sport), [day, sport]);
  const before = CAMPS_BEFORE.filter(({ other }) => !sport || (sport === 'cycling' && !other));
  const offered = SPORTS.filter(({ id }) => id === sport || campsFrom(day, id).length > 0);
  const months = [...new Set(camps.map(({ from }) => monthAndYear(from)))];
  return (
    <main className={`${WIDTH} pt-6 pb-14 sm:pt-8`}>
      <h1 className="font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        Multi-day camps
      </h1>
      <p className="mt-3 max-w-[42rem] text-[1.125rem]">
        Weekends and weeks away for people with disabilities, and a few day camps that run for
        several days. Open one to see who it is for, what it costs and how to sign up.
      </p>
      <h2 id="sports" className="mt-7 scroll-mt-4 font-bold text-[1.1875rem]">
        What would you like to do?
      </h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {[null, ...offered.map(({ id }) => id)].map((id) => (
          <li key={id}>
            <PageLink
              page={`camps=${id ?? ''}`}
              part="#sports"
              current={id === sport}
              className={`flex min-h-12 items-center rounded-full border px-4 font-bold ${
                id === sport
                  ? 'border-navy bg-navy text-white'
                  : 'border-line bg-paper hover:border-emphasis'
              }`}
            >
              {id ? sportName(id) : 'All camps'}
            </PageLink>
          </li>
        ))}
      </ul>
      <p className="mt-5 font-bold">{camps.length === 1 ? '1 camp' : `${camps.length} camps`}</p>
      <CampsMap key={sport} camps={camps} />
      {months.map((month) => (
        <section key={month} className="mt-9">
          <h2 className={HEADING}>{month}</h2>
          <CampLists
            coming={camps.filter(({ from }) => monthAndYear(from) === month)}
            before={[]}
          />
        </section>
      ))}
      <CampLists coming={[]} before={before} />
      <p className="mt-8 text-ink2">
        Checked on {dayWords(CAMPS_CHECKED)} on each organizer’s website. Look there before you make
        plans, since dates change.{' '}
        <a href={`${SUGGEST}?camp`} className={LINK}>
          Tell us about a camp that’s missing
        </a>
      </p>
      <p className="mt-3">
        <PageLink page="grants=camp" className={LINK}>
          See grants that help pay for a camp
        </PageLink>
      </p>
    </main>
  );
}
