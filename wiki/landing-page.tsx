import { Find } from './find';
import { COUNTED_SPORTS, ORGANIZATIONS, PLACE_COUNT } from './organizations';
import trail from './pictures/trail.webp';
import { Camps, Grants, Join } from './sections';
import { HEADING, PageLink, WIDTH } from './shell';

/** Whose wiki this is, and what it is for. */
function About() {
  return (
    <section
      aria-labelledby="about"
      className="overflow-hidden rounded-3xl bg-navy text-white md:grid md:grid-cols-[1.15fr_1fr]"
    >
      <div className="p-6 sm:p-9 lg:p-11">
        <p className="font-bold text-gold-hi">Part of Able Bodied, a nonprofit</p>
        <h1
          id="about"
          className="mt-2 font-bold font-display text-[2rem] leading-[1.12] sm:text-[2.625rem]"
        >
          Get back out into nature
        </h1>
        <p className="mt-3 max-w-[34rem] text-[1.125rem]">
          Our goal is to get people with disabilities out into nature and active again. This wiki
          helps you find a place to go, something to ride, and a grant to help pay for it.
        </p>
        <a
          href="https://ablebodied.org/#about"
          className="mt-5 inline-flex min-h-12 items-center rounded-full border-2 border-white px-6 font-bold hover:bg-white/10"
        >
          About Able Bodied
        </a>
      </div>
      <img
        src={trail}
        alt="A dirt trail beside a lake, seen from the seat of a handcycle"
        width={1200}
        height={999}
        className="h-52 w-full object-cover object-[50%_80%] md:h-full md:max-h-[24rem]"
      />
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
    <main className={`${WIDTH} pt-5 pb-14 sm:pt-7`}>
      <About />
      <h2 className="mt-10 font-bold font-display text-[1.875rem] text-emphasis leading-[1.1] sm:mt-12 sm:text-[2.375rem]">
        Find adaptive sports near you
      </h2>
      <p className="mt-2.5 mb-6 max-w-[42rem] text-[1.125rem]">
        {PLACE_COUNT} places to ride, ski, paddle, climb and more, from {ORGANIZATIONS.length}{' '}
        organizations.
      </p>
      <Find sport={null} />
      <Sports />
      <Camps day={day} sport={null} />
      <Grants day={day} />
      <Join />
    </main>
  );
}
