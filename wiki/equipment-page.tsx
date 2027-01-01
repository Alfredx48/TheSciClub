import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { COUNTED_SPORTS } from './counted-sports';
import { GuideLinks } from './guide-links';
import { guidesFor } from './guide-search';
import { inUse, typesOf } from './guides';
import { STYLES } from './handcycles';
import { MAKER_COUNT } from './organization';
import { HEADING, PageLink, WIDTH } from './shell';

const FOUND = 9;
/** Types named for each sport. */
const NAMED = 3;

/** The sports whose guide has types of equipment. Cycling's are the types of handcycles. */
const GUIDES = COUNTED_SPORTS.map((sport) => ({
  ...sport,
  types: sport.id === 'cycling' ? STYLES : typesOf(sport.id),
})).filter(({ types }) => types.length > 0);

/** All the sports equipment: a search, the guide of each sport, and the makers. */
export function EquipmentPage() {
  const [words, setWords] = useState('');
  const found = useMemo(() => guidesFor(words), [words]);
  return (
    <main className={`${WIDTH} pt-6 pb-14 sm:pt-8`}>
      <h1 className="font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        Sports equipment
      </h1>
      <p className="mt-3 max-w-[42rem] text-[1.125rem]">
        What there is, what it is good for, and what it costs.
      </p>
      <label className="mt-6 block">
        <span className="mb-1 block font-bold">Sport, equipment or model</span>
        <span className="relative block">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-ink2"
          />
          <input
            type="search"
            value={words}
            onChange={(event) => {
              setWords(event.target.value);
            }}
            placeholder="For example, mono-ski or Bowhead"
            className="h-12 w-full rounded-xl border border-grey bg-paper pr-3 pl-11 text-[1.0625rem] placeholder:text-ink2"
          />
        </span>
      </label>
      <div aria-live="polite" className="mt-3 empty:hidden">
        {found.length > 0 && <GuideLinks key={words} found={found} few={FOUND} />}
        {found.length === 0 && words.trim().length > 2 && (
          <p className="font-bold">Nothing found. Try a sport, a kind of equipment or a model.</p>
        )}
      </div>

      <ul className="mt-8 grid gap-3 sm:mt-10 md:grid-cols-2">
        {GUIDES.map(({ id, name, icon: Icon, types }) => {
          const photo = inUse(id);
          return (
            <li key={id}>
              <PageLink
                page={`sport=${id}`}
                part="#types"
                className="flex h-full overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
              >
                {photo && (
                  <img
                    src={photo.src}
                    alt=""
                    loading="lazy"
                    className="w-28 shrink-0 bg-tint object-cover sm:w-40"
                  />
                )}
                <span className="min-w-0 p-3.5 sm:p-4">
                  <span className="flex items-center gap-2 font-bold text-[1.125rem] text-emphasis leading-snug">
                    <Icon aria-hidden="true" className="h-6 w-6 shrink-0 max-sm:hidden" />
                    <span className="underline underline-offset-4">{name}</span>
                  </span>
                  <span className="mt-1 block font-bold">{types.length} types</span>
                  <span className="block text-ink2">
                    {id === 'cycling' && <span>Handcycles: </span>}
                    <span>
                      {types
                        .slice(0, NAMED)
                        .map((type) => type.name)
                        .join('; ')}
                    </span>
                    {types.length > NAMED && ';\u00a0…'}
                  </span>
                </span>
              </PageLink>
            </li>
          );
        })}
      </ul>

      <section className="mt-12 sm:mt-14">
        <h2 className={HEADING}>Who makes it</h2>
        <PageLink
          page="makers="
          className="mt-4 inline-flex min-h-13 items-center rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white hover:underline"
        >
          See all {MAKER_COUNT} equipment makers
        </PageLink>
      </section>
    </main>
  );
}
