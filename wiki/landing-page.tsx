import { ArrowRight } from 'lucide-react';
import { COUNTED_SPORTS } from './counted-sports';
import { COUNTS } from './counts';
import { inUse } from './guides';
import { Find } from './lazy-find';
import { type Kind, MAKER_COUNT } from './organization';
import trail from './pictures/trail.webp';
import { Camps, Grants, Join } from './sections';
import { HEADING, PageLink, SUGGEST, WIDTH } from './shell';
import { HANDCYCLING_ONLY, isOpen, SPORTS } from './sports';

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
          Find your own “Able Bodied” adventure
        </h1>
        <p className="mt-2 max-w-[44rem] sm:text-[1.0625rem]">
          The goal of this wiki is to create the most comprehensive worldwide guide to adaptive
          sports and activities. Help others find hidden gems by{' '}
          <a href={SUGGEST} className="underline underline-offset-4">
            adding locations, pictures, or new equipment
          </a>
          .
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

/**
 * The sports with a guide, then those whose guide is still to come. On a phone each has only its
 * sign, two in a row; where there is room, somebody at it too.
 */
function Sports() {
  const waiting = SPORTS.filter(({ id }) => !isOpen(id));
  return (
    <section id="sports" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Explore different sports</h2>
      <ul className={`mt-5 grid gap-3 ${HANDCYCLING_ONLY ? '' : 'grid-cols-2 lg:grid-cols-3'}`}>
        {COUNTED_SPORTS.map(({ id, name, icon: Icon, count }, n) => {
          const photo = inUse(id);
          // Alone in the last row on a phone, a card has all of its width.
          const alone = n % 2 === 0 && n === COUNTED_SPORTS.length - 1;
          return (
            <li key={id} className={alone ? 'max-lg:col-span-2' : ''}>
              <PageLink
                page={`sport=${id}`}
                className={`flex h-full overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis ${HANDCYCLING_ONLY ? 'flex-col sm:flex-row' : 'flex-col'}`}
              >
                {photo && (
                  <img
                    src={photo.src}
                    alt=""
                    loading="lazy"
                    className={`w-full bg-tint object-cover ${HANDCYCLING_ONLY ? 'h-40 sm:h-44 sm:w-80' : 'h-48 max-sm:hidden'}`}
                  />
                )}
                <span
                  className={`flex grow gap-3.5 sm:items-center sm:p-5 ${HANDCYCLING_ONLY ? 'items-center p-4' : `p-3.5 ${alone ? 'items-center' : 'max-sm:flex-col max-sm:gap-2'}`}`}
                >
                  <span
                    className={`grid shrink-0 place-items-center rounded-xl bg-navy text-white ${HANDCYCLING_ONLY ? 'h-12 w-12' : 'h-10 w-10 sm:h-12 sm:w-12'}`}
                  >
                    <Icon
                      aria-hidden="true"
                      className={HANDCYCLING_ONLY ? 'h-7 w-7' : 'h-6 w-6 sm:h-7 sm:w-7'}
                    />
                  </span>
                  <span className="grow">
                    <span className="block font-bold font-display text-[1.125rem] text-emphasis leading-tight sm:text-[1.25rem]">
                      {name}
                    </span>
                    <span className="mt-0.5 block">
                      {HANDCYCLING_ONLY && 'Types of handcycles, pros and cons, prices, camps and '}
                      {count.toLocaleString('en-US')} places
                    </span>
                  </span>
                  <ArrowRight
                    aria-hidden="true"
                    className="h-5 w-5 shrink-0 text-emphasis max-sm:hidden"
                  />
                </span>
              </PageLink>
            </li>
          );
        })}
      </ul>
      {waiting.length > 0 && (
        <>
          <h3 className="mt-6 font-bold text-[1.125rem]">Guides coming soon</h3>
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {waiting.map(({ id, name, icon: Icon }) => (
              <li
                key={id}
                className="flex min-h-14 items-center gap-2.5 rounded-xl bg-tint px-3 py-2 text-ink2 leading-snug sm:px-4"
              >
                <Icon aria-hidden="true" className="h-6 w-6 shrink-0" />
                {name}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The wiki's front page: whose it is, the map, sports, camps, grants, and the club. */
export function LandingPage({ day, kind }: { day: string; kind: Kind }) {
  return (
    <main className={`${WIDTH} pt-4 pb-14 sm:pt-5`}>
      <About />
      <h2 className="mt-7 font-bold font-display text-[1.625rem] text-emphasis leading-[1.1] sm:mt-9 sm:text-[2rem]">
        Find {HANDCYCLING_ONLY ? 'handcycling' : 'adaptive sports'} near you or when you travel
      </h2>
      <p className="mt-1.5 hidden max-w-[42rem] sm:block">
        {COUNTS.places.toLocaleString('en-US')} places to {HANDCYCLING_ONLY ? 'ride' : 'go'}, from{' '}
        {COUNTS.organizations.toLocaleString('en-US')} organizations, and {MAKER_COUNT}{' '}
        {HANDCYCLING_ONLY ? 'handcycle' : 'equipment'} makers.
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
