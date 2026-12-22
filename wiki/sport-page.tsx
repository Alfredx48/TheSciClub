import { ArrowRight, Zap } from 'lucide-react';
import { Find } from './find';
import { CYCLE_STYLES } from './handcycles';
import { QuadFriendly } from './icons';
import { byOrganization, COUNTED_SPORTS, isPlaced, matching } from './organizations';
import { Camps, Join } from './sections';
import { HANDCYCLES, HEADING, LINK, PageLink, WIDTH } from './shell';
import { SPORTS, type SportId } from './sports';

function Styles() {
  return (
    <section id="styles" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Which cycle fits you?</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        A handcycle is pedaled with your arms. Each style is made for a different kind of ride. The
        last two are not handcycles, for when a motor or your legs do the work.
      </p>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CYCLE_STYLES.map((style) => (
          <li
            key={style.name}
            className="flex flex-col overflow-hidden rounded-2xl border border-line bg-paper"
          >
            <img
              src={style.picture}
              alt={style.model}
              width={320}
              height={240}
              loading="lazy"
              className="h-44 w-full bg-white object-contain p-2"
            />
            <div className="flex grow flex-col border-line border-t p-4 sm:p-5">
              <h3 className="font-bold text-[1.1875rem] leading-snug">
                <a href={style.link} className={LINK}>
                  {style.name}
                </a>
              </h3>
              <p className="mt-1.5">{style.about}</p>
              <dl className="mt-3 grid gap-1.5">
                <div>
                  <dt className="font-bold">Good for</dt>
                  <dd className="text-ink2">{style.good}</dd>
                </div>
                <div>
                  <dt className="font-bold">Keep in mind</dt>
                  <dd className="text-ink2">{style.mind}</dd>
                </div>
              </dl>
              <ul className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-4">
                <li>{style.models === 1 ? '1 model' : `${style.models} models`}</li>
                {!!style.eAssist && (
                  <li className="flex items-center gap-1.5">
                    <Zap aria-hidden="true" className="h-4.5 w-4.5" />
                    {style.eAssist} with e-assist
                  </li>
                )}
                {style.quad > 0 && (
                  <li className="flex items-center gap-1.5">
                    <QuadFriendly className="h-4.5 w-4.5" />
                    {style.quad} quad friendly
                  </li>
                )}
              </ul>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-4 max-w-[46rem] text-ink2">
        E-assist is a motor that helps while you pedal, fitted or as an option. Quad friendly means
        it can be ordered with controls or grips for quadriplegics.{' '}
        <a href={HANDCYCLES} className={LINK}>
          See every maker
        </a>
      </p>
    </section>
  );
}

function Lessons() {
  return (
    <section className="mt-14 rounded-2xl border border-line bg-paper p-5 sm:mt-16 sm:p-6 lg:grid lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
      <div>
        <h2 className="font-bold font-display text-[1.375rem] leading-snug">
          Never tried a handcycle?
        </h2>
        <p className="mt-1.5 max-w-[44rem] text-[1.0625rem]">
          Able Bodied gives free 1:1 lessons on electric assist handcycles in San Jose and
          Sebastopol, California, and answers questions by video call from anywhere.
        </p>
      </div>
      <a
        href="https://ablebodied.org/#lessons"
        className="mt-4 flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white lg:mt-0"
      >
        Book a free lesson
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </a>
    </section>
  );
}

function Paying() {
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Help paying for it</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        Grants can pay for part of your equipment, lessons or a camp, and Get1Help2 guides you
        through applying.{' '}
        <PageLink sport={null} part="#grants" className={LINK}>
          See the grant guide
        </PageLink>
      </p>
    </section>
  );
}

function OtherSports({ sport }: { sport: SportId }) {
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Other sports</h2>
      <ul className="mt-4 flex flex-wrap gap-2">
        {COUNTED_SPORTS.filter(({ id }) => id !== sport).map(({ id, name, icon: Icon }) => (
          <li key={id}>
            <PageLink
              sport={id}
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
      <PageLink sport={null} part="#sports" className={`${LINK} inline-flex min-h-11 items-center`}>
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
      <Find sport={sport} />
      {sport === 'cycling' && (
        <>
          <Styles />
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
