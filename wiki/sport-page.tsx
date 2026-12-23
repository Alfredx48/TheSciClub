import { Find } from './find';
import { StyleGuide } from './handcycle-cards';
import { byOrganization, COUNTED_SPORTS, isPlaced, MAKER_COUNT, matching } from './organizations';
import { Camps, Join, Paying } from './sections';
import { HEADING, LINK, PageLink, WIDTH } from './shell';
import { SPORTS, type SportId } from './sports';

function OtherSports({ sport }: { sport: SportId }) {
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Other sports</h2>
      <ul className="mt-4 flex flex-wrap gap-2">
        {COUNTED_SPORTS.filter(({ id }) => id !== sport).map(({ id, name, icon: Icon }) => (
          <li key={id}>
            <PageLink
              page={`sport=${id}`}
              className="flex min-h-12 items-center gap-2 rounded-full border border-line bg-paper px-4 font-bold hover:border-emphasis"
            >
              <Icon aria-hidden="true" className="h-5 w-5 text-emphasis" />
              {name}
            </PageLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The handcycle guide: every type side by side, with the way to its models. */
function Handcycles() {
  return (
    <section id="types" className="mt-9 sm:mt-10">
      <h2 className={HEADING}>Different types of handcycles</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        You pedal a handcycle with your arms. The last two run on a motor or your legs instead.
      </p>
      <StyleGuide />
      <p className="mt-4 max-w-[46rem] text-ink2">
        Prices are for new ones in US dollars, before options. E-assist is a motor that helps while
        you pedal. Quad friendly means it can be ordered with controls or grips for quadriplegics.
      </p>
      <PageLink page="makers=" className={`${LINK} mt-2 inline-flex min-h-11 items-center`}>
        See all {MAKER_COUNT} handcycle makers
      </PageLink>
    </section>
  );
}

/** One sport: for cycling the types of handcycles, then its camps, and where to do it. */
export function SportPage({ sport, day }: { sport: SportId; day: string }) {
  const { name, about, icon: Icon } = SPORTS.find(({ id }) => id === sport) ?? SPORTS[0];
  const all = matching(sport, '').filter(({ maker }) => !maker);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="" part="#sports" className={`${LINK} inline-flex min-h-11 items-center`}>
        All sports
      </PageLink>
      <div className="mt-2 flex items-center gap-4">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-navy text-white sm:h-16 sm:w-16">
          <Icon aria-hidden="true" className="h-8 w-8 sm:h-9 sm:w-9" />
        </span>
        <h1 className="font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
          {name}
        </h1>
      </div>
      <p className="mt-3 max-w-[42rem] text-[1.125rem]">
        {about}. {all.filter(isPlaced).length} places, from {byOrganization(all).length}{' '}
        organizations.
      </p>
      {sport === 'cycling' && <Handcycles />}
      <Camps day={day} sport={sport} />
      <section id="map" className="mt-14 sm:mt-16">
        <h2 className={`${HEADING} mb-4`}>Where to go</h2>
        <Find kind={sport} />
      </section>
      <Paying />
      {COUNTED_SPORTS.length > 1 && <OtherSports sport={sport} />}
      <Join />
    </main>
  );
}
