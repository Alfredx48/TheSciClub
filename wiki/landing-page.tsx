import { ArrowRight } from 'lucide-react';
import { Find } from './find';
import {
  COUNTED_SPORTS,
  type Kind,
  MAKER_COUNT,
  ORGANIZATIONS,
  PLACE_COUNT,
} from './organizations';
import trail from './pictures/trail.webp';
import { Camps, Grants, Join } from './sections';
import { HEADING, PageLink, WIDTH } from './shell';
import { isOpen, SPORTS } from './sports';

/** Whose wiki this is, and what it is for. Short, so that the map is on the first screen. */
function About() {
  return (
    <section
      aria-labelledby="about"
      className="overflow-hidden rounded-3xl bg-navy text-white md:grid md:grid-cols-[1fr_17rem]"
    >
      <div className="px-5 py-5 sm:px-8 sm:py-7">
        <h1
          id="about"
          className="font-bold font-display text-[1.625rem] leading-[1.15] sm:text-[2rem]"
        >
          Find your own Able Bodied adventure
        </h1>
        <p className="mt-2 max-w-[44rem] sm:text-[1.0625rem]">
          Our goal is the most comprehensive online guide to adaptive sports organizations around
          the world, with guides that help people with disabilities connect and get out there. We
          start with handcycling.
        </p>
        <a
          href="https://ablebodied.org/#about"
          className="mt-1 inline-flex min-h-11 items-center font-bold text-gold-hi underline underline-offset-4"
        >
          Part of Able Bodied, a nonprofit
        </a>
      </div>
      <div className="relative hidden md:block">
        <img
          src={trail}
          alt="A dirt trail beside a lake, seen from the seat of a handcycle"
          className="absolute inset-0 h-full w-full object-cover object-[50%_80%]"
        />
      </div>
    </section>
  );
}

/** The sports with a guide, large, then those whose guide is still to come. */
function Sports() {
  return (
    <section id="sports" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Explore different sports</h2>
      <ul className="mt-5 grid gap-3">
        {COUNTED_SPORTS.map(({ id, name, icon: Icon, count }) => (
          <li key={id}>
            <PageLink
              page={`sport=${id}`}
              className="flex items-center gap-4 rounded-2xl border-2 border-navy bg-paper p-4 hover:bg-tint sm:gap-5 sm:p-6"
            >
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-navy text-white sm:h-16 sm:w-16">
                <Icon aria-hidden="true" className="h-8 w-8 sm:h-9 sm:w-9" />
              </span>
              <span className="grow">
                <span className="block font-bold font-display text-[1.375rem] text-emphasis leading-tight sm:text-[1.625rem]">
                  {name}
                </span>
                <span className="mt-1 block sm:text-[1.0625rem]">
                  {id === 'cycling' && 'Types of handcycles, pros and cons, prices, camps and '}
                  {count} places
                </span>
              </span>
              <ArrowRight aria-hidden="true" className="h-6 w-6 shrink-0 text-emphasis" />
            </PageLink>
          </li>
        ))}
      </ul>
      <h3 className="mt-6 font-bold text-[1.125rem]">Guides coming soon</h3>
      <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {SPORTS.filter(({ id }) => !isOpen(id)).map(({ id, name, icon: Icon }) => (
          <li
            key={id}
            className="flex min-h-14 items-center gap-2.5 rounded-xl bg-tint px-3 py-2 text-ink2 leading-snug sm:px-4"
          >
            <Icon aria-hidden="true" className="h-6 w-6 shrink-0" />
            {name}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The wiki's front page: whose it is, the map, sports, camps, grants, and the club. */
export function LandingPage({ day, kind }: { day: string; kind: Kind }) {
  return (
    <main className={`${WIDTH} pt-4 pb-14 sm:pt-5`}>
      <About />
      <h2 className="mt-7 font-bold font-display text-[1.625rem] text-emphasis leading-[1.1] sm:mt-9 sm:text-[2rem]">
        Find handcycling near you
      </h2>
      <p className="mt-1.5 hidden max-w-[42rem] sm:block">
        {PLACE_COUNT} places to ride, from {ORGANIZATIONS.length} organizations, and {MAKER_COUNT}{' '}
        handcycle makers.
      </p>
      <div className="mt-4">
        <Find kind={null} first={kind} />
      </div>
      <Sports />
      <Camps day={day} sport={null} />
      <Grants day={day} />
      <Join />
    </main>
  );
}
