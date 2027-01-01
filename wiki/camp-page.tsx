import { ArrowRight, CalendarDays } from 'lucide-react';
import { CAMPS_CHECKED, type Camp, signUpWords } from './camps';
import { dayWords, rangeWords } from './dates';
import { Fact, List } from './facts';
import { LINKED } from './linked';
import { About } from './rich-text';
import { LINK, PageLink, suggestForCamp, WIDTH } from './shell';
import { sportName } from './sports';

/** One camp: when, where, who it is for, what it costs and how to sign up. */
export function CampPage({ camp, day }: { camp: Camp; day: string }) {
  const { name, host, org, by, where, at, from, to, about, only, apply, open } = camp;
  const { cost, help, who, plan, link, page } = camp;
  const organization = LINKED[org ?? ''];
  const over = to < day;
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="camps=" className={`${LINK} inline-flex min-h-11 items-center`}>
        All camps
      </PageLink>
      <h1 className="mt-2 font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        {name}
      </h1>
      <About of={`CAMP-${camp.id}`} words={about} className="mt-3 max-w-[42rem] text-[1.125rem]" />
      {only && <p className="mt-2 font-bold text-[1.125rem]">{only}</p>}
      <section className="mt-6 rounded-2xl border border-line bg-paper p-5 sm:p-7">
        <p className="flex items-start gap-2.5 rounded-xl bg-tint px-4 py-3 font-bold text-[1.0625rem] text-emphasis">
          <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          {rangeWords(from, to)}
        </p>
        <dl className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact name="Where">{at ? `${at}, ${where}` : where}</Fact>
          <Fact name="Run by">
            {organization ? (
              <PageLink page={`org=${organization.slug}`} className={LINK}>
                {host}
              </PageLink>
            ) : by ? (
              <PageLink page={`grant=${by}`} className={LINK}>
                {host}
              </PageLink>
            ) : (
              host
            )}
            {camp.with && `, with ${camp.with}`}
          </Fact>
          <Fact name="Sign up">{over ? 'This camp is over' : signUpWords(apply)}</Fact>
          {camp.sports.length > 0 && (
            <Fact name="Sports">{camp.sports.map(sportName).join(', ')}</Fact>
          )}
          <Fact name="Cost">{cost ?? 'Not known yet'}</Fact>
          {help && <Fact name="Help with the cost">{help}</Fact>}
        </dl>
        {(who ?? plan) && (
          <div className="mt-6 gap-x-8 border-line border-t pt-5 md:columns-2">
            <List name="Who can come" items={who} />
            <List name="The plan" items={plan} />
          </div>
        )}
        <a
          href={over ? (page ?? link) : link}
          className="mt-3 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
        >
          {open && !over ? 'Sign up on their website' : 'Camp details on their website'}
          <ArrowRight aria-hidden="true" className="h-5 w-5" />
        </a>
        {page && !over && (
          <a
            href={page}
            className={`${LINK} mt-2 flex min-h-11 items-center sm:mt-0 sm:ml-6 sm:inline-flex`}
          >
            Read more there
          </a>
        )}
      </section>
      <p className="mt-5 text-ink2">
        Checked on their website, {dayWords(CAMPS_CHECKED)}.{' '}
        <a href={suggestForCamp(camp.id)} className={LINK}>
          Add photos or details
        </a>
      </p>
      <p className="mt-8 max-w-[44rem] text-[1.0625rem]">
        Some grants help pay for a camp.{' '}
        <PageLink page="grants=camp" className={LINK}>
          See grants for camps
        </PageLink>
      </p>
    </main>
  );
}
