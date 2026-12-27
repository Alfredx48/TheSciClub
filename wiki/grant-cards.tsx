import { ArrowRight, CalendarDays, Hourglass } from 'lucide-react';
import { Fact, List } from './facts';
import { type Funder, type Grant, type Listed, partOf, roundsAfter, stateOf } from './grants';
import { LINK, PageLink } from './shell';

/** The way to one-on-one help from Able Bodied. */
export function Get1Help2() {
  return (
    <div className="mt-5 rounded-2xl border-2 border-gold bg-paper p-5 sm:p-6 lg:grid lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
      <div>
        <h2 className="font-bold font-display text-[1.375rem] leading-snug">Get1Help2</h2>
        <p className="mt-1.5 max-w-[44rem] text-[1.0625rem]">
          An{' '}
          <a href="https://ablebodied.org" className={LINK}>
            Able Bodied
          </a>{' '}
          program. We guide you through grants and fundraising for your own handcycle. In return,
          you help two more people do the same.
        </p>
      </div>
      <a
        href="https://docs.google.com/forms/d/e/1FAIpQLScvId37xTRWqdMilIS33CzxnLYJwuZy2kjVGP7tYAfu5IZlRQ/viewform"
        className="mt-4 flex min-h-13 items-center justify-center gap-2 rounded-full bg-gold px-7 font-bold text-[1.0625rem] text-on-gold hover:bg-gold-hi lg:mt-0"
      >
        Get started
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </a>
    </div>
  );
}

/** Grants in short. Each opens its funder's page. */
export function GrantCards({ grants }: { grants: readonly Listed[] }) {
  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {grants.map(({ funder, grant, words }) => (
        <li
          key={`${funder.id} ${grant.name}`}
          className="relative flex flex-col rounded-2xl border border-line bg-paper p-4 hover:border-grey sm:p-5"
        >
          <h3 className="font-bold text-[1.1875rem] leading-snug">
            <PageLink
              page={`grant=${funder.id}`}
              className={`${LINK} after:absolute after:inset-0`}
            >
              {funder.name}
            </PageLink>
          </h3>
          <p className="mt-1 font-bold">{grant.name}</p>
          <p className="mt-1.5 text-ink2">{grant.short}</p>
          {grant.amount !== 'Not listed' && (
            <p className="mt-1.5">
              You get: {grant.amount.charAt(0).toLowerCase() + grant.amount.slice(1)}
            </p>
          )}
          <p className="mt-auto flex items-start gap-2 pt-3 font-bold">
            <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
            {words}
          </p>
          {grant.spend && (
            <p className="mt-1.5 flex items-start gap-2">
              <Hourglass aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
              <span>Time to spend it: {grant.spend}</span>
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** What an organization's own page says of one of its grants. */
export function GrantBrief({ funder, grant, day }: { funder: Funder; grant: Grant; day: string }) {
  const { name, short, amount, spend, rules, cannot } = grant;
  return (
    <section className="mt-4 rounded-2xl border border-line bg-paper p-5 sm:p-6">
      <h3 className="font-bold text-[1.25rem] leading-snug">{name}</h3>
      <p className="mt-1.5">{short}</p>
      <p className="mt-3 flex items-start gap-2 font-bold">
        <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        <span>
          {stateOf(grant, day).words}
          <span className="block font-normal">{roundsAfter(grant, day)}</span>
        </span>
      </p>
      <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Fact name="Who can apply">{rules.disability}</Fact>
        {rules.lives && <Fact name="Where you live">{rules.lives}</Fact>}
        <Fact name="You get">{amount}</Fact>
        {spend && <Fact name="Time to spend it">{spend}</Fact>}
      </dl>
      {cannot && (
        <div className="mt-4 -mb-5">
          <List name="Who can’t apply" items={cannot} />
        </div>
      )}
      <PageLink
        page={`grant=${funder.id}`}
        part={`#${partOf(grant)}`}
        className={`${LINK} mt-3 inline-flex min-h-11 items-center`}
      >
        All rules, and what to prepare
      </PageLink>
    </section>
  );
}
