import type { Page } from './address';
import { dayWords } from './dates';
import { Get1Help2, GrantCards } from './grant-cards';
import {
  GIVERS,
  GRANT_COUNT,
  GRANTS_CHECKED,
  listed,
  NEEDS,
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

/** Every grant we know of, by when to apply. */
export function GrantsPage({ day, need }: { day: string; need: NeedId | null }) {
  const grants = listed(day, need);
  const kinds: readonly { page: Page; name: string; on: boolean }[] = [
    { page: 'grants=', name: 'All grants', on: !need },
    ...NEEDS.map(({ id, name }) => ({ page: `grants=${id}` as const, name, on: need === id })),
  ];
  return (
    <main className={`${WIDTH} pt-6 pb-14 sm:pt-8`}>
      <h1 className="font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        Grant guide
      </h1>
      <p className="mt-3 max-w-[42rem] text-[1.125rem]">
        {GRANT_COUNT} grants from {GIVERS.length} organizations.
      </p>
      <Get1Help2 />
      <h2 id="kinds" className="mt-9 scroll-mt-4 font-bold text-[1.1875rem]">
        What for?
      </h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {kinds.map(({ page, name, on }) => (
          <li key={page}>
            <PageLink
              page={page}
              part="#kinds"
              current={on}
              className={`flex min-h-12 items-center rounded-full border px-4 font-bold ${
                on ? 'border-navy bg-navy text-white' : 'border-line bg-paper hover:border-emphasis'
              }`}
            >
              {name}
            </PageLink>
          </li>
        ))}
      </ul>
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
        <a href={SUGGEST} className={LINK}>
          Add a missing grant
        </a>
      </p>
    </main>
  );
}
