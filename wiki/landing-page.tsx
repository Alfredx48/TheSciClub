import { ArrowRight } from 'lucide-react';
import { Find } from './find';
import { StyleCards } from './handcycle-cards';
import { type Kind, MAKER_COUNT, ORGANIZATIONS, PLACE_COUNT } from './organizations';
import trail from './pictures/trail.webp';
import { Camps, Grants, Join } from './sections';
import { HEADING, LINK, PageLink, WIDTH } from './shell';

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
          the world, with guides that help people with disabilities connect and get out there.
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

function EquipmentGuide() {
  return (
    <section id="equipment" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Equipment guide</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        Handcycles first: what each type is good for, what it costs, and where to find one.
      </p>
      <StyleCards />
      <div className="mt-5 flex flex-wrap items-center gap-x-7 gap-y-3">
        <PageLink
          page="handcycles="
          className="inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
        >
          Compare the types
          <ArrowRight aria-hidden="true" className="h-5 w-5" />
        </PageLink>
        <PageLink page="makers=" className={`${LINK} inline-flex min-h-11 items-center`}>
          See all {MAKER_COUNT} equipment makers
        </PageLink>
      </div>
    </section>
  );
}

/** The wiki's front page: whose it is, the map, equipment, camps, grants, and the club. */
export function LandingPage({ day, kind }: { day: string; kind: Kind }) {
  return (
    <main className={`${WIDTH} pt-4 pb-14 sm:pt-5`}>
      <About />
      <h2 className="mt-7 font-bold font-display text-[1.625rem] text-emphasis leading-[1.1] sm:mt-9 sm:text-[2rem]">
        Find adaptive sports near you
      </h2>
      <p className="mt-1.5 hidden max-w-[42rem] sm:block">
        {PLACE_COUNT} places to ride, ski, paddle, climb and more, from {ORGANIZATIONS.length}{' '}
        organizations.
      </p>
      <div className="mt-4">
        <Find kind={null} first={kind} />
      </div>
      <EquipmentGuide />
      <Camps day={day} sport={null} />
      <Grants day={day} />
      <Join />
    </main>
  );
}
