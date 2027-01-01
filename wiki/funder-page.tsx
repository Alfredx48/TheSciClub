import { ArrowRight, CalendarDays, Check, Hourglass, X } from 'lucide-react';
import { CampLists } from './camp-cards';
import { CAMPS, CAMPS_BEFORE } from './camps';
import { dayWords } from './dates';
import { Fact, List } from './facts';
import { Get1Help2 } from './grant-cards';
import { Steps } from './grant-steps';
import {
  type Funder,
  GRANTS_CHECKED,
  type Grant,
  partOf,
  roundsAfter,
  stackedWith,
  stateOf,
} from './grants';
import { LINKED } from './linked';
import { About } from './rich-text';
import { HEADING, LINK, PageLink, suggestForGrants, WIDTH } from './shell';

const NOT_SAID = 'They do not say';

/** Who can apply and who can't, always with the same questions, so that one grant is read like another. */
function Eligibility({ grant: { rules, cannot = [], name } }: { grant: Grant }) {
  const { disability, lives, age, money, also = [] } = rules;
  const answers = [
    { ask: 'Disability', answer: disability },
    { ask: 'Where you live', answer: lives },
    { ask: 'Age', answer: age },
    { ask: 'Income', answer: money },
  ];
  return (
    <section
      aria-label={`Who can apply for: ${name}`}
      className="mt-6 grid gap-x-10 gap-y-6 rounded-2xl border-2 border-emphasis p-4 sm:p-6 md:grid-cols-[3fr_2fr]"
    >
      <div>
        <h4 className="font-bold text-[1.1875rem]">Who can apply</h4>
        <dl className="mt-2 divide-y divide-line">
          {answers.map(({ ask, answer }) => (
            <div key={ask} className="py-2 sm:grid sm:grid-cols-[8.5rem_1fr] sm:gap-4">
              <dt className="font-bold">{ask}</dt>
              <dd className={answer ? '' : 'text-ink2'}>{answer ?? NOT_SAID}</dd>
            </div>
          ))}
        </dl>
        <Marked items={also} Icon={Check} />
      </div>
      <div>
        <h4 className="font-bold text-[1.1875rem]">Who can’t apply</h4>
        {cannot.length > 0 ? (
          <Marked items={cannot} Icon={X} />
        ) : (
          <p className="mt-2 text-ink2">They name nobody. Ask them if you are not sure.</p>
        )}
      </div>
    </section>
  );
}

function Marked({ items, Icon }: { items: readonly string[]; Icon: typeof Check }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 grid gap-2">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2.5">
          <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emphasis" />
          {item}
        </li>
      ))}
    </ul>
  );
}

/** The other grants for the same thing, in the order to apply. */
function Stack({ funder, day }: { funder: Funder; day: string }) {
  const [grant] = funder.grants;
  const others = grant ? stackedWith(funder, grant, day) : [];
  if (!grant || others.length === 0) return null;
  const [need] = grant.pays;
  return (
    <section id="stack" className="mt-10 scroll-mt-4">
      <h2 className={HEADING}>Other grants to add to this one</h2>
      <p className="mt-2 max-w-[44rem] text-[1.0625rem]">
        One grant rarely pays for everything. Apply in this order, and tell each of them what else
        you applied for and got.
      </p>
      <Steps grants={others} here={grant} day={day} />
      {need && (
        <PageLink
          page={`grants=${need}`}
          part="#calendar"
          className={`${LINK} mt-3 inline-flex min-h-11 items-center`}
        >
          See them all in the year calendar
        </PageLink>
      )}
    </section>
  );
}

function OneGrant({ grant, day }: { grant: Grant; day: string }) {
  const { state, words } = stateOf(grant, day);
  // The words already say it, unless they are about one round of several.
  const later = roundsAfter(grant, day);
  const when = later || (grant.when === words ? '' : grant.when);
  return (
    <section
      id={partOf(grant)}
      className="mt-6 scroll-mt-4 rounded-2xl border border-line bg-paper p-5 sm:p-7"
    >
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
      <p className="mt-2 flex items-start gap-2.5 rounded-xl bg-canvas px-4 py-3 text-[1.0625rem]">
        <Hourglass aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        <span>
          <span className="font-bold">Time to spend it</span>
          <span className="block">
            {grant.spend ?? 'They do not say. Ask before you accept.'}
            {grant.spendFromUs && (
              <span className="block text-[0.9375rem] text-ink2">
                From Able Bodied’s experience. Their website gives no date.
              </span>
            )}
          </span>
        </span>
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
        <Fact name="You get">{grant.amount}</Fact>
        {grant.decision && <Fact name="You hear back">{grant.decision}</Fact>}
        {grant.paid && <Fact name="The money goes">{grant.paid}</Fact>}
        {grant.again && <Fact name="Apply again">{grant.again}</Fact>}
      </dl>
      {grant.given && (
        <dl className="mt-4">
          <Fact name="What they gave">{grant.given}</Fact>
        </dl>
      )}
      <Eligibility grant={grant} />
      <div className="mt-6 grid gap-x-8 md:grid-cols-2">
        <List name="Pays for" items={grant.covers} />
        <List name="Does not pay for" items={grant.not} />
        <List name="What to prepare" items={grant.prepare} />
        {grant.stack && (
          <div className="mb-5">
            <h3 className="font-bold text-[1.0625rem]">Together with other grants</h3>
            <p className="mt-1">{grant.stack}</p>
          </div>
        )}
      </div>
      <a
        href={grant.link}
        className="mt-1 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
      >
        {state === 'open' || state === 'always'
          ? 'Apply on their website'
          : 'Details on their website'}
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
  const organization = LINKED[funder.org ?? ''];
  const camps = CAMPS.filter(({ by, to }) => by === id && to >= day);
  const campsBefore = CAMPS_BEFORE.filter(({ by }) => by === id);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="grants=" className={`${LINK} inline-flex min-h-11 items-center`}>
        All grants
      </PageLink>
      <h1 className="mt-2 font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        {name}
      </h1>
      <About of={`GRANT-${id}`} words={about} className="mt-3 max-w-[42rem] text-[1.125rem]" />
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
      {organization && (
        <PageLink
          page={`org=${organization.slug}`}
          className={`${LINK} inline-flex min-h-11 items-center`}
        >
          {name}: sports, photos and map
        </PageLink>
      )}
      <h2 className={`${HEADING} mt-7`}>
        {campaign ? 'How it works' : grants.length === 1 ? 'The grant' : 'Their grants'}
      </h2>
      {grants.map((grant) => (
        <OneGrant key={grant.name} grant={grant} day={day} />
      ))}
      {!campaign && <Stack funder={funder} day={day} />}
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
      {camps.length + campsBefore.length > 0 && (
        <section id="camps" className="mt-10">
          <h2 className={HEADING}>Their camps</h2>
          <CampLists coming={camps} before={campsBefore} />
        </section>
      )}
      <section className="mt-8 rounded-2xl border border-line bg-paper p-5 sm:p-6 lg:grid lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
        <div>
          <h2 className="font-bold text-[1.1875rem]">Do you work at {name}, or know more?</h2>
          <p className="mt-1 max-w-[44rem]">
            {unchecked ?? `We checked this on their website, ${dayWords(GRANTS_CHECKED)}.`} The form
            opens with what we have, so you only add or change what you know.
          </p>
        </div>
        <a
          href={suggestForGrants(id)}
          className="mt-4 flex min-h-13 items-center justify-center rounded-full border-2 border-emphasis px-7 font-bold text-[1.0625rem] text-emphasis hover:bg-tint lg:mt-0"
        >
          Add or update details
        </a>
      </section>
      <Get1Help2 />
    </main>
  );
}
