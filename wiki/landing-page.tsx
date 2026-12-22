import { ArrowRight, CalendarDays } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import clubIcon from '../public/brand/sci-club-app-icon.svg?url';
import { CAMP_GUIDE, CAMPS, CAMPS_BEFORE, CAMPS_CHECKED } from './camps';
import { dayOf, dayWords, monthOf, nextWindow, rangeWords, today } from './dates';
import { Find } from './find';
import { GRANT_GUIDE, GRANTS, GRANTS_CHECKED, type Grant } from './grants';
import { COUNTED_SPORTS, ORGANIZATIONS } from './organizations';
import { isSport, type SportId } from './sports';

const WIDTH = 'mx-auto w-full max-w-[76rem] px-4 sm:px-6';
const HEADING = 'font-bold font-display text-[1.75rem] leading-tight sm:text-[2rem]';
const LINK = 'font-bold text-emphasis underline underline-offset-4 hover:decoration-2';
/** Until equipment has a page here, today's wiki has it. */
const HANDCYCLES = 'https://wiki.ablebodied.org/shelves/handcycle-manufacturers';
const SUGGEST = 'https://ablebodied.org/update/';

const NAV = [
  { href: '#map', label: 'Map' },
  { href: '#sports', label: 'Sports' },
  { href: '#camps', label: 'Camps' },
  { href: '#grants', label: 'Grants' },
  { href: '#join', label: 'Join' },
];

function Header() {
  return (
    <header className="border-line border-b bg-paper">
      <div className={`${WIDTH} flex flex-wrap items-center justify-between gap-x-8`}>
        <a
          href="./"
          className="flex min-h-14 items-center font-bold font-display text-[1.375rem] text-emphasis"
        >
          Able Bodied Wiki
        </a>
        <nav aria-label="Main" className="-mx-2.5 flex flex-wrap">
          {NAV.map(({ href, label }) => (
            <a
              key={label}
              href={href}
              className="flex min-h-12 items-center px-2.5 font-bold text-ink underline-offset-4 hover:underline"
            >
              {label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}

function Sports({ sport, onSport }: { sport: SportId | null; onSport: (sport: SportId) => void }) {
  return (
    <section id="sports" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Browse by sport</h2>
      <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {COUNTED_SPORTS.map(({ id, name, about, icon: Icon, count }) => (
          <li key={id}>
            <a
              href={`?sport=${id}#map`}
              aria-current={sport === id ? 'true' : undefined}
              onClick={(event) => {
                // Opened in a new tab, it is an ordinary link.
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                onSport(id);
              }}
              className="flex h-full flex-col rounded-2xl border border-line bg-paper p-4 hover:border-emphasis aria-[current]:border-emphasis aria-[current]:ring-1 aria-[current]:ring-emphasis"
            >
              <Icon aria-hidden="true" className="h-8 w-8 text-emphasis" />
              <span className="mt-3 font-bold text-[1.125rem] leading-snug">{name}</span>
              <span className="mt-1 hidden text-ink2 sm:block">{about}</span>
              <span className="mt-auto pt-2">{count} places</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Camps({ day }: { day: string }) {
  const coming = CAMPS.filter(({ to }) => to >= day);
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
      <h3 className="mt-7 font-bold text-[1.1875rem]">Held in 2026, no 2027 dates yet</h3>
      <ul className="mt-2 grid gap-x-8 md:grid-cols-2">
        {CAMPS_BEFORE.map(({ name, where, when, link }) => (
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

/** Open ones first, then by when they open, then those with no day. */
function inOrder(day: string) {
  return GRANTS.map((grant) => ({ grant, next: nextWindow(grant.windows, day) })).toSorted((a, b) =>
    (a.next?.opens ?? '9').localeCompare(b.next?.opens ?? '9'),
  );
}

function GrantCard({ grant, next }: { grant: Grant; next: ReturnType<typeof nextWindow> }) {
  const { name, amount, about, link, otherwise } = grant;
  return (
    <li className="flex flex-col rounded-2xl border border-line bg-paper p-4 sm:p-5">
      <h3 className="font-bold text-[1.1875rem] leading-snug">
        <a href={link} className={LINK}>
          {name}
        </a>
      </h3>
      <p className="mt-1.5 text-ink2">{about}</p>
      <p className="mt-1.5">{amount}</p>
      <p className="mt-auto flex items-start gap-2 pt-3 font-bold">
        <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        {next
          ? next.open
            ? `Open now, until ${dayWords(next.closes)}`
            : `Opens ${dayWords(next.opens)}`
          : otherwise}
      </p>
    </li>
  );
}

function Grants({ day }: { day: string }) {
  return (
    <section id="grants" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Grant guide</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        These groups help pay for handcycles, sit-skis and other equipment, and for lessons and
        camps.
      </p>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {inOrder(day).map(({ grant, next }) => (
          <GrantCard key={grant.name} grant={grant} next={next} />
        ))}
      </ul>
      <p className="mt-4 text-ink2">
        Dates checked on each funder’s website, {dayWords(GRANTS_CHECKED)}.{' '}
        <a href={GRANT_GUIDE} className={LINK}>
          See the full grant guide
        </a>
      </p>
    </section>
  );
}

function Join() {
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

const sportInAddress = (): SportId | null => {
  const value = new URLSearchParams(window.location.search).get('sport');
  return isSport(value) ? value : null;
};

/** The wiki's front page: the map, the sports, camps, grants, and the way into the club. */
export function LandingPage() {
  const [sport, setSport] = useState(sportInAddress);
  const [day] = useState(() => today());
  const find = useRef<HTMLDivElement>(null);

  // The sport is in the address, so the page can be shared or opened again as it is.
  useEffect(() => {
    const address = new URL(window.location.href);
    if (sport) address.searchParams.set('sport', sport);
    else address.searchParams.delete('sport');
    window.history.replaceState(null, '', address);
  }, [sport]);

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <Header />
      <main className={`${WIDTH} pt-7 pb-14 sm:pt-10`}>
        <h1 className="font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
          Find adaptive sports near you
        </h1>
        <p className="mt-3 mb-6 max-w-[42rem] text-[1.125rem]">
          {ORGANIZATIONS.length} places to ride, ski, paddle, climb and more.
        </p>
        <div ref={find} tabIndex={-1} className="scroll-mt-4 outline-none">
          <Find sport={sport} onSport={setSport} />
        </div>
        <Sports
          sport={sport}
          onSport={(next) => {
            setSport(next);
            find.current?.focus({ preventScroll: true });
            find.current?.scrollIntoView();
          }}
        />
        <Camps day={day} />
        <Grants day={day} />
        <Join />
      </main>
      <footer className="border-line border-t bg-paper">
        <div className={`${WIDTH} flex flex-wrap items-center gap-x-8 gap-y-1 py-5`}>
          <p>Something wrong or missing?</p>
          <a href={SUGGEST} className={`${LINK} flex min-h-11 items-center`}>
            Suggest an edit
          </a>
          <a href={HANDCYCLES} className={`${LINK} flex min-h-11 items-center`}>
            Handcycles
          </a>
          <a href="https://ablebodied.org" className={`${LINK} flex min-h-11 items-center`}>
            About Able Bodied
          </a>
        </div>
      </footer>
    </div>
  );
}
