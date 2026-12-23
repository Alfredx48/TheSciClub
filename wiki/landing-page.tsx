import { Find } from './find';
import { COUNTED_SPORTS, ORGANIZATIONS, PLACE_COUNT } from './organizations';
import trail from './pictures/trail.webp';
import { Camps, Grants, Join } from './sections';
import { HEADING, PageLink, WIDTH } from './shell';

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

function Sports() {
  return (
    <section id="sports" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Browse by sport</h2>
      <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {COUNTED_SPORTS.map(({ id, name, about, icon: Icon, count }) => (
          <li key={id}>
            <PageLink
              page={`sport=${id}`}
              className="flex h-full flex-col rounded-2xl border border-line bg-paper p-4 hover:border-emphasis"
            >
              <Icon aria-hidden="true" className="h-8 w-8 self-start text-emphasis" />
              <span className="mt-3 font-bold text-[1.125rem] leading-snug">{name}</span>
              <span className="mt-1 hidden text-ink2 sm:block">{about}</span>
              <span className="mt-auto pt-2">{count} places</span>
            </PageLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The wiki's front page: whose it is, the map, the sports, camps, grants, and the club. */
export function LandingPage({ day }: { day: string }) {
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
        <Find sport={null} />
      </div>
      <Sports />
      <Camps day={day} sport={null} />
      <Grants day={day} />
      <Join />
    </main>
  );
}
