import { Find } from './find';
import { StyleCards } from './handcycle-cards';
import { byOrganization, COUNTED_SPORTS, isPlaced, matching } from './organizations';
import { Camps, Join, Lessons, Paying } from './sections';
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

/** One sport: where to do it, and for cycling the kinds of cycles, then its camps. */
export function SportPage({ sport, day }: { sport: SportId; day: string }) {
  const { name, about, icon: Icon } = SPORTS.find(({ id }) => id === sport) ?? SPORTS[0];
  const all = matching(sport, '');
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="" part="#map" className={`${LINK} inline-flex min-h-11 items-center`}>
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
      <p className="mt-3 mb-6 max-w-[42rem] text-[1.125rem]">
        {about}. {all.filter(isPlaced).length} places, from {byOrganization(all).length}{' '}
        organizations.
      </p>
      <Find kind={sport} />
      {sport === 'cycling' && (
        <>
          <section id="styles" className="mt-14 sm:mt-16">
            <h2 className={HEADING}>Which handcycle fits you?</h2>
            <StyleCards />
            <PageLink
              page="handcycles="
              className={`${LINK} mt-4 inline-flex min-h-11 items-center`}
            >
              Compare them in the handcycle guide
            </PageLink>
          </section>
          <Lessons />
        </>
      )}
      <Camps day={day} sport={sport} />
      <Paying />
      <OtherSports sport={sport} />
      <Join />
    </main>
  );
}
