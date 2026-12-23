import { ArrowRight } from 'lucide-react';
import { ProsAndCons } from './handcycle-cards';
import { ofStyle, priceRange, STYLES } from './handcycles';
import { Join, Lessons, Paying } from './sections';
import { HEADING, LINK, PageLink, WIDTH } from './shell';

/** The handcycle guide: every type side by side, with the way to its models. */
export function HandcyclesPage() {
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="" part="#equipment" className={`${LINK} inline-flex min-h-11 items-center`}>
        Equipment guide
      </PageLink>
      <h1 className="mt-1 font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        Handcycle guide
      </h1>
      <p className="mt-3 max-w-[44rem] text-[1.125rem]">
        You pedal a handcycle with your arms. A few cousins are here too: motor only, or for legs
        that can pedal. The classic has two wheels in the back and one in front: great on roads and
        gravel, but the front wheel can lose its grip on dirt. For trails, many have two wheels in
        front and are driven by the back one.
      </p>
      <ul className="mt-7 grid gap-4">
        {STYLES.map((style) => {
          const { id, name, about, picture, shows } = style;
          const cycles = ofStyle(id);
          const range = priceRange(cycles);
          return (
            <li
              key={id}
              className="overflow-hidden rounded-2xl border border-line bg-paper md:grid md:grid-cols-[17rem_1fr]"
            >
              <img
                src={picture}
                alt={shows}
                width={320}
                height={240}
                loading="lazy"
                className="h-48 w-full bg-white object-contain p-3 md:h-full"
              />
              <div className="border-line border-t p-5 md:border-t-0 md:border-l md:p-6">
                <h2 className="font-bold font-display text-[1.5rem] leading-tight">{name}</h2>
                {range && <p className="mt-1 font-bold">{range}</p>}
                <p className="mt-2 mb-4 max-w-[44rem]">{about}</p>
                <ProsAndCons style={style} />
                <PageLink
                  page={`handcycles=${id}`}
                  className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-full bg-navy px-6 font-bold text-white"
                >
                  {cycles.length === 1
                    ? 'See the model and where it is'
                    : `See ${cycles.length} models and where to find one`}
                  <ArrowRight aria-hidden="true" className="h-5 w-5" />
                </PageLink>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-ink2">Prices are for new ones sold in US dollars, before options.</p>
      <section className="mt-14 sm:mt-16">
        <h2 className={HEADING}>Who makes them</h2>
        <p className="mt-2 text-[1.0625rem]">
          <PageLink page="makers=" className={LINK}>
            See the makers on a map
          </PageLink>
        </p>
      </section>
      <Lessons />
      <Paying />
      <Join />
    </main>
  );
}
