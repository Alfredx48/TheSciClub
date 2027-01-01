import { monthLetter, monthOf } from './dates';
import { byDate, Limits } from './grant-steps';
import { barsOf, type Listed, monthsFrom, partOf, placeOf, roundsAfter, STEPS } from './grants';
import { HEADING, LINK, PageLink } from './shell';

const percent = (part: number) => `${(part * 100).toFixed(2)}%`;
/** The bars take the color that turns gold in the dark, where navy cannot be seen. */
const POSTED = 'bg-emphasis';
const USUAL = 'border-2 border-emphasis border-dashed bg-emphasis/20';
const ANY_TIME = 'border border-emphasis/70 bg-tint';
/** Today's line, which stands out from the bars in light and dark. */
const TODAY = 'w-0.5 bg-gold ring-1 ring-canvas dark:bg-ink';
const ROW = 'lg:grid lg:grid-cols-[17rem_1fr] lg:gap-x-6';

function Months({ months }: { months: readonly string[] }) {
  return (
    <div aria-hidden="true" className="grid grid-cols-12 font-bold text-[0.9375rem] text-ink2">
      {months.map((month) => (
        <span key={month} className="border-line border-l pl-1 sm:pl-1.5">
          <span className="sm:hidden">{monthLetter(month)}</span>
          <span className="max-sm:hidden">{monthOf(month)}</span>
        </span>
      ))}
    </div>
  );
}

/** One grant's year. What the bars show is also said in words, under them. */
function Year({
  one: { funder, grant, words },
  day,
  now,
}: {
  one: Listed;
  day: string;
  now: number;
}) {
  const later = roundsAfter(grant, day);
  return (
    <li className={`${ROW} border-line border-t py-3.5`}>
      <div>
        <PageLink page={`grant=${funder.id}`} part={`#${partOf(grant)}`} className={LINK}>
          {funder.name}
        </PageLink>
        <p>{grant.name}</p>
        <Limits grant={grant} />
      </div>
      <div className="mt-2 lg:mt-0">
        <div aria-hidden="true" className="relative h-7 overflow-hidden rounded-md bg-canvas">
          {/* A line for each month. */}
          <div className="absolute inset-0 grid grid-cols-12">
            {Array.from({ length: 12 }, (_, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: twelve lines, always the same
              <span key={n} className="border-line border-l first:border-l-0" />
            ))}
          </div>
          {barsOf(grant, day).map(({ from, to, sure }) => (
            <span
              key={from}
              className={`absolute inset-y-1 min-w-2 rounded ${
                grant.allYear ? ANY_TIME : sure ? POSTED : USUAL
              }`}
              style={{ left: percent(from), width: percent(to - from) }}
            />
          ))}
          <span className={`absolute inset-y-0 ${TODAY}`} style={{ left: percent(now) }} />
        </div>
        <p className="mt-1.5">
          <span className="font-bold">{words}</span>
          {later && <span className="block">{later}</span>}
          {grant.spend && <span className="block text-ink2">Time to spend it: {grant.spend}</span>}
        </p>
      </div>
    </li>
  );
}

function Named({ title, grants }: { title: string; grants: readonly Listed[] }) {
  if (grants.length === 0) return null;
  return (
    <div className="border-line border-t py-3.5">
      <p className="font-bold">{title}</p>
      <ul className="mt-1 gap-x-6 sm:columns-2 lg:columns-3">
        {grants.map(({ funder, grant }) => (
          <li key={`${funder.id} ${grant.name}`} className="break-inside-avoid py-1.5">
            <PageLink page={`grant=${funder.id}`} part={`#${partOf(grant)}`} className={LINK}>
              {funder.name}
            </PageLink>
            <span className="block text-[0.9375rem] text-ink2">{grant.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Twelve months from this one: when each grant takes applications, by how long its money then waits. */
export function GrantCalendar({ grants, day }: { grants: readonly Listed[]; day: string }) {
  const months = monthsFrom(day);
  const now = placeOf(day, months);
  const current = grants.filter(({ grant }) => !grant.paused);
  if (current.length === 0) return null;
  return (
    <section id="calendar" className="mt-10 scroll-mt-4">
      <h2 className={HEADING}>When to apply, and in what order</h2>
      <p className="mt-2 max-w-[44rem] text-[1.0625rem]">
        Some money waits while you find the rest, and some must be spent at once. Start at the top.
      </p>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5">
        {[
          { look: POSTED, name: 'Dates they posted' },
          {
            look: USUAL,
            name: 'Usual time, dates not posted yet',
          },
          { look: ANY_TIME, name: 'Any time' },
        ].map(({ look, name }) => (
          <li key={name} className="flex items-center gap-2">
            <span aria-hidden="true" className={`h-5 w-8 rounded ${look}`} />
            {name}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className={`h-5 ${TODAY}`} />
          Today
        </li>
      </ul>
      {STEPS.map(({ step, name, about }) => {
        const group = current.filter(({ grant }) => (grant.step ?? 0) === step).toSorted(byDate);
        const rows = group.filter(
          ({ grant }) => barsOf(grant, day).length > 0 && !(step === 0 && grant.allYear),
        );
        const rest = group.filter((one) => !rows.includes(one));
        return (
          group.length > 0 && (
            <section
              key={step}
              className="mt-5 rounded-2xl border border-line bg-paper px-4 pt-4 pb-1 sm:px-6 sm:pt-5"
            >
              <h3 className="font-bold font-display text-[1.375rem] leading-snug">{name}</h3>
              <p className="mt-0.5">{about}</p>
              {rows.length > 0 && (
                <>
                  <div className={`${ROW} mt-3 pb-1`}>
                    <span />
                    <Months months={months} />
                  </div>
                  <ul>
                    {rows.map((one) => (
                      <Year
                        key={`${one.funder.id} ${one.grant.name}`}
                        one={one}
                        day={day}
                        now={now}
                      />
                    ))}
                  </ul>
                </>
              )}
              <Named title="Apply any time" grants={rest.filter(({ grant }) => grant.allYear)} />
              <Named title="No dates posted" grants={rest.filter(({ grant }) => !grant.allYear)} />
            </section>
          )
        );
      })}
    </section>
  );
}
