import { ArrowRight } from 'lucide-react';
import clubIcon from '../public/brand/sci-club-app-icon.svg?url';
import { CAMP_GUIDE, CAMPS, CAMPS_BEFORE, CAMPS_CHECKED } from './camps';
import { dayOf, dayWords, monthOf, rangeWords } from './dates';
import { Get1Help2, GrantCards } from './grant-cards';
import { comingUp, GIVERS, GRANT_COUNT } from './grants';
import { HEADING, LINK, PageLink } from './shell';
import type { SportId } from './sports';

/** The camps still to come, for one sport or for all. */
export function Camps({ day, sport }: { day: string; sport: SportId | null }) {
  const coming = CAMPS.filter(({ to, sports }) => to >= day && (!sport || sports.includes(sport)));
  // All of last year's were for cycling.
  const before = !sport || sport === 'cycling' ? CAMPS_BEFORE : [];
  if (coming.length + before.length === 0) return null;
  return (
    <section id="camps" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Multi-day camps</h2>
      {coming.length > 0 && (
        <ul className="mt-5 grid gap-3 md:grid-cols-2">
          {coming.map(({ name, where, from, to, about, link }) => (
            <li
              key={name}
              className="flex gap-4 rounded-2xl border border-line bg-paper p-4 sm:p-5"
            >
              <div
                aria-hidden="true"
                className="grid h-16 w-16 shrink-0 content-center rounded-xl bg-navy text-center text-white"
              >
                <span className="font-bold text-[0.9375rem] leading-tight">{monthOf(from)}</span>
                <span className="font-bold font-display text-[1.625rem] leading-none">
                  {dayOf(from)}
                </span>
              </div>
              <div>
                <h3 className="font-bold text-[1.1875rem] leading-snug">
                  <a href={link} className={LINK}>
                    {name}
                  </a>
                </h3>
                <p className="mt-1">
                  {rangeWords(from, to)}
                  <br />
                  {where}
                </p>
                <p className="mt-1.5 text-ink2">{about}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {before.length > 0 && (
        <h3 className="mt-7 font-bold text-[1.1875rem]">Held in 2026, no 2027 dates yet</h3>
      )}
      <ul className="mt-2 grid gap-x-8 md:grid-cols-2">
        {before.map(({ name, where, when, link }) => (
          <li key={name} className="border-line border-b py-3">
            <a href={link} className={LINK}>
              {name}
            </a>
            <span className="block text-ink2">
              {where}. Was in {when}.
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-ink2">
        Dates checked on each organizer’s website, {dayWords(CAMPS_CHECKED)}.{' '}
        <a href={CAMP_GUIDE} className={LINK}>
          See the guide to the 2026 camps
        </a>
      </p>
    </section>
  );
}

/** The next grants, and the way to all of them. */
export function Grants({ day }: { day: string }) {
  return (
    <section id="grants" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Grant guide</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        {GIVERS.length} organizations help pay for handcycles, monoskis and other equipment, and for
        lessons, camps and therapy. These come up next.
      </p>
      <Get1Help2 />
      <GrantCards grants={comingUp(day, 6)} />
      <PageLink
        page="grants="
        className="mt-5 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
      >
        See all {GRANT_COUNT} grants
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </PageLink>
    </section>
  );
}

/** The way into the club. */
export function Join() {
  return (
    <section
      aria-labelledby="join"
      className="mt-14 grid gap-6 rounded-3xl bg-navy p-6 text-white sm:mt-16 sm:p-9 lg:grid-cols-[1fr_auto] lg:items-center lg:gap-12"
    >
      <div>
        <p className="flex items-center gap-2.5 font-bold text-gold-hi">
          <img src={clubIcon} alt="" className="h-9 w-9 rounded-[0.5625rem]" />
          The SCI Club
        </p>
        <h2 id="join" className={`${HEADING} mt-3`}>
          Talk to people who have been there
        </h2>
        <p className="mt-2 max-w-[40rem] text-[1.0625rem]">
          The SCI Club is a private, invite-only club for people with spinal cord injury, their
          families and friends, and the staff who work with them. Members talk about places and
          equipment, and go to events together.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <a
          href="https://thesciclub.com/request-invite"
          className="flex min-h-13 items-center justify-center gap-2 rounded-full bg-gold px-7 font-bold text-[1.0625rem] text-on-gold hover:bg-gold-hi"
        >
          Ask for an invite
          <ArrowRight aria-hidden="true" className="h-5 w-5" />
        </a>
        <a
          href="https://thesciclub.com/events"
          className="flex min-h-13 items-center justify-center rounded-full border-2 border-white px-7 font-bold text-[1.0625rem] hover:bg-white/10"
        >
          See public events
        </a>
      </div>
    </section>
  );
}
