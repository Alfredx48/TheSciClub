import { ArrowRight, CalendarDays } from 'lucide-react';
import type { Listed } from './grants';
import { LINK, PageLink } from './shell';

/** The way to one-on-one help from Able Bodied. */
export function Get1Help2({ linked = true }: { linked?: boolean }) {
  return (
    <div className="mt-5 rounded-2xl border-2 border-gold bg-paper p-5 sm:p-6 lg:grid lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
      <div>
        <h2 className="font-bold font-display text-[1.375rem] leading-snug">
          Get 1:1 help applying for grants
        </h2>
        <p className="mt-1.5 max-w-[44rem] text-[1.0625rem]">
          Get1Help2 is a program of{' '}
          <a href="https://ablebodied.org" className={LINK}>
            Able Bodied
          </a>
          , the nonprofit behind this wiki, for people who want their own handcycle. We help you
          choose one that fits you, guide you one on one through your grant applications, and help
          you create a tax-deductible fundraiser on{' '}
          {linked ? (
            <PageLink page="grant=help-hope-live" className={LINK}>
              Help Hope Live
            </PageLink>
          ) : (
            'Help Hope Live'
          )}
          . There is an online meeting every month where people share how it is going. All we ask in
          return is that you bring at least two more people into the program.
        </p>
      </div>
      <a
        href="https://ablebodied.org/#Get1Help2"
        className="mt-4 flex min-h-13 items-center justify-center gap-2 rounded-full bg-gold px-7 font-bold text-[1.0625rem] text-on-gold hover:bg-gold-hi lg:mt-0"
      >
        Get help with a grant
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
          className="flex flex-col rounded-2xl border border-line bg-paper p-4 sm:p-5"
        >
          <h3 className="font-bold text-[1.1875rem] leading-snug">
            <PageLink page={`grant=${funder.id}`} className={LINK}>
              {funder.name}
            </PageLink>
          </h3>
          <p className="mt-1 font-bold">{grant.name}</p>
          <p className="mt-1.5 text-ink2">{grant.short}</p>
          {grant.amount !== 'Not listed' && <p className="mt-1.5">{grant.amount}</p>}
          <p className="mt-auto flex items-start gap-2 pt-3 font-bold">
            <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
            {words}
          </p>
        </li>
      ))}
    </ul>
  );
}
