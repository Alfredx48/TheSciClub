import { ArrowRight, CalendarDays } from 'lucide-react';
import type { ReactNode } from 'react';
import { dayWords } from './dates';
import { Get1Help2 } from './grant-cards';
import { type Funder, GRANTS_CHECKED, type Grant, laterRounds, stateOf } from './grants';
import { HEADING, LINK, PageLink, SUGGEST, WIDTH } from './shell';

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-bold">{name}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function List({ name, items = [] }: { name: string; items?: readonly string[] | undefined }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-5 break-inside-avoid">
      <h4 className="font-bold text-[1.0625rem]">{name}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function OneGrant({ grant, day }: { grant: Grant; day: string }) {
  const { state, words } = stateOf(grant, day);
  // The words already say it, unless they are about one round of several.
  const later = laterRounds(grant, day);
  const when =
    later.length > 0 ? `Then ${later.join(', and ')}` : grant.when === words ? '' : grant.when;
  return (
    <section className="mt-6 rounded-2xl border border-line bg-paper p-5 sm:p-7">
      <h3 className="font-bold font-display text-[1.5rem] leading-tight">{grant.name}</h3>
      <p className="mt-2 max-w-[44rem] text-[1.0625rem]">{grant.short}</p>
      <p
        className={`mt-4 flex items-start gap-2.5 rounded-xl px-4 py-3 font-bold text-[1.0625rem] ${
          state === 'closed' ? 'bg-canvas' : 'bg-tint text-emphasis'
        }`}
      >
        <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        <span>
          {words}
          {when && <span className="block font-normal text-ink">{when}</span>}
        </span>
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
        <Fact name="Amount">{grant.amount}</Fact>
        {grant.decision && <Fact name="You hear back">{grant.decision}</Fact>}
        {grant.paid && <Fact name="The money goes">{grant.paid}</Fact>}
        {grant.spend && <Fact name="Spend it">{grant.spend}</Fact>}
        {grant.again && <Fact name="Apply again">{grant.again}</Fact>}
      </dl>
      <div className="mt-6 gap-x-8 border-line border-t pt-5 md:columns-2">
        <List name="Who can apply" items={grant.who} />
        <List name="Pays for" items={grant.covers} />
        <List name="What to prepare" items={grant.prepare} />
        <List name="Does not pay for" items={grant.not} />
      </div>
      <a
        href={grant.link}
        className="mt-1 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
      >
        {state === 'open' || state === 'always'
          ? 'Apply on their website'
          : 'See it on their website'}
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </a>
    </section>
  );
}

/** One organization that gives grants, and each of its grants. */
export function FunderPage({ funder, day }: { funder: Funder; day: string }) {
  const {
    id,
    name,
    about,
    website,
    email,
    phone,
    place,
    tips = [],
    unchecked,
    campaign,
    grants,
  } = funder;
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="grants=" className={`${LINK} inline-flex min-h-11 items-center`}>
        All grants
      </PageLink>
      <h1 className="mt-2 font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        {name}
      </h1>
      <p className="mt-3 max-w-[42rem] text-[1.125rem]">{about}</p>
      {place && <p className="mt-1.5 text-ink2">{place}</p>}
      <p className="mt-2 flex flex-wrap gap-x-6">
        <a href={website} className={`${LINK} inline-flex min-h-11 items-center`}>
          Website
        </a>
        {email && (
          <a href={`mailto:${email}`} className={`${LINK} inline-flex min-h-11 items-center`}>
            {email}
          </a>
        )}
        {phone && (
          <a
            href={`tel:${phone.replace(/[^\d]/g, '')}`}
            className={`${LINK} inline-flex min-h-11 items-center`}
          >
            {phone}
          </a>
        )}
      </p>
      <h2 className={`${HEADING} mt-7`}>
        {campaign ? 'How it works' : grants.length === 1 ? 'The grant' : 'Their grants'}
      </h2>
      {grants.map((grant) => (
        <OneGrant key={grant.name} grant={grant} day={day} />
      ))}
      {tips.length > 0 && (
        <section className="mt-8">
          <h2 className="font-bold text-[1.1875rem]">Good to know</h2>
          {tips.map((tip) => (
            <p key={tip} className="mt-1.5 max-w-[46rem]">
              {tip}
            </p>
          ))}
        </section>
      )}
      <section className="mt-8 rounded-2xl border border-line bg-paper p-5 sm:p-6 lg:grid lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
        <div>
          <h2 className="font-bold text-[1.1875rem]">Do you work at {name}, or see a mistake?</h2>
          <p className="mt-1 max-w-[44rem]">
            {unchecked ?? `We checked this on their website, ${dayWords(GRANTS_CHECKED)}.`} The form
            opens with what we have, so you only change what is wrong or missing.
          </p>
        </div>
        <a
          href={`${SUGGEST}?grant=${id}`}
          className="mt-4 flex min-h-13 items-center justify-center rounded-full border-2 border-emphasis px-7 font-bold text-[1.0625rem] text-emphasis hover:bg-tint lg:mt-0"
        >
          Correct or add something
        </a>
      </section>
      <Get1Help2 linked={!campaign} />
    </main>
  );
}
