import { CalendarDays, Hourglass } from 'lucide-react';
import { CONDITIONS, type Grant, type Listed, partOf, roundsAfter, STEPS } from './grants';
import { LINK, PageLink } from './shell';
import { stateName } from './states';

/** With no end to the money's time, as many as help somebody choose. */
const FEW_UNKNOWN = 6;

/** Whom it is only for, or for first, and whether it must come last, in a few words. */
export function Limits({ grant: { fit = {}, last } }: { grant: Grant }) {
  const { conditions, states, first, ages, service } = fit;
  const kinds = CONDITIONS.filter(({ id }) => conditions?.includes(id)).map(({ name }) => name);
  return [
    kinds.length === 1 && `${kinds[0]} only`,
    ages === 'kids' && 'Kids only',
    service && 'Veterans and first responders only',
    states && `Only in ${states.map(stateName).join(', ')}`,
    first && `People in ${first.map(stateName).join(', ')} come first`,
    last && 'Pays the last part, once you have the rest',
  ]
    .filter((words) => typeof words === 'string')
    .map((words) => (
      <p key={words} className="text-[0.9375rem] text-ink2">
        {words}
      </p>
    ));
}

/** The dated ones first, soonest first, then those one can apply for any day. */
export const byDate = (a: Listed, b: Listed): number =>
  Number(a.order === '') - Number(b.order === '') || a.order.localeCompare(b.order);

/** Grants in the order to apply for them: whose money waits, whose must be spent in time, and whose at once. */
export function Steps({
  grants,
  here,
  day,
}: {
  grants: readonly Listed[];
  here: Grant;
  day: string;
}) {
  return (
    <ol className="mt-4 grid gap-4">
      {STEPS.map(({ step, name, about }) => {
        const group = grants.filter(({ grant }) => (grant.step ?? 0) === step).toSorted(byDate);
        const shown = step === 0 ? group.slice(0, FEW_UNKNOWN) : group;
        const mine = (here.step ?? 0) === step;
        if (shown.length === 0 && !mine) return null;
        return (
          <li key={step} className="rounded-2xl border border-line bg-paper p-5 sm:p-6">
            <h3 className="font-bold text-[1.1875rem]">{name}</h3>
            <p className="text-ink2">{about}</p>
            {mine && (
              <p className="mt-3 rounded-xl bg-tint px-4 py-2.5 font-bold text-emphasis">
                {here.name} is here
              </p>
            )}
            <ul className="mt-1 divide-y divide-line">
              {shown.map(({ funder, grant, words }) => {
                const later = roundsAfter(grant, day);
                return (
                  <li
                    key={`${funder.id} ${grant.name}`}
                    className="gap-x-8 py-3 last:pb-0 md:grid md:grid-cols-2"
                  >
                    <div>
                      <PageLink
                        page={`grant=${funder.id}`}
                        part={`#${partOf(grant)}`}
                        className={LINK}
                      >
                        {funder.name}
                      </PageLink>
                      <p>{grant.name}</p>
                      {grant.amount !== 'Not listed' && <p>{grant.amount}</p>}
                      <Limits grant={grant} />
                    </div>
                    <div className="mt-1.5 md:mt-0">
                      <p className="flex items-start gap-2 font-bold">
                        <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
                        <span>
                          {words}
                          {later && <span className="block font-normal">{later}</span>}
                        </span>
                      </p>
                      {grant.spend && (
                        <p className="mt-1 flex items-start gap-2">
                          <Hourglass aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
                          {grant.spend}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
