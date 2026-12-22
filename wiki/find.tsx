import { ChevronDown, ExternalLink, Search } from 'lucide-react';
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import {
  COUNTED_SPORTS,
  isPlaced,
  matching,
  ORGANIZATIONS,
  type Organization,
  type Placed,
  placeOf,
} from './organizations';
import { isSport, type SportId, sportName } from './sports';

// The map's code is far bigger than the rest of the page, so the page is there first.
const WikiMap = lazy(() => import('./map').then(({ WikiMap }) => ({ default: WikiMap })));

const FEW = 6;
const MORE = 20;
/** Sports named for each place in the list. */
const NAMED = 3;
const places = (n: number) => (n === 1 ? '1 place' : `${n} places`);

/** A place's first few sports, the one looked for before the others. */
function sportsLine(sports: readonly SportId[], first: SportId | null): string {
  const names = sports.toSorted((a, b) => Number(b === first) - Number(a === first)).map(sportName);
  return names.length > NAMED + 1
    ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more`
    : names.join(', ');
}

function Row({ organization, sport }: { organization: Organization; sport: SportId | null }) {
  const { name, website, wiki, sports } = organization;
  const where = placeOf(organization);
  return (
    <li className="border-line border-b last:border-b-0">
      <a
        href={wiki ?? website}
        className="block px-4 py-3 text-ink hover:bg-tint focus-visible:outline-offset-[-3px]"
      >
        <span className="font-bold text-emphasis underline underline-offset-2">{name}</span>
        {!wiki && (
          <ExternalLink
            role="img"
            aria-label="Opens their own website"
            className="ml-1.5 inline h-4 w-4 align-[-2px] text-ink2"
          />
        )}
        {where && <span className="block">{where}</span>}
        {sports.length > 0 && (
          <span className="block text-[0.9375rem] text-ink2">{sportsLine(sports, sport)}</span>
        )}
      </a>
    </li>
  );
}

interface View {
  ids: ReadonlySet<string>;
  of: readonly Placed[];
}

interface Props {
  sport: SportId | null;
  onSport: (sport: SportId | null) => void;
}

/** The map of every place, what narrows it, and the same places as a list. */
export function Find({ sport, onSport }: Props) {
  const [words, setWords] = useState('');
  const [inView, setInView] = useState<View | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(FEW);

  const list = useRef<HTMLDivElement>(null);

  const found = useMemo(() => matching(sport, words), [sport, words]);
  const onMap = useMemo(() => found.filter(isPlaced), [found]);
  const elsewhere = found.length - onMap.length;

  const onView = useCallback((ids: string[], of: readonly Placed[]) => {
    setInView({ ids: new Set(ids), of });
    setPicked(null);
    setShown(FEW);
  }, []);
  const onPick = useCallback((ids: string[]) => {
    setPicked(new Set(ids));
    setShown(MORE);
    // On a phone the list is under the map: bring what was picked onto the screen.
    requestAnimationFrame(() => {
      list.current?.scrollIntoView({ block: window.innerWidth < 1024 ? 'center' : 'nearest' });
    });
  }, []);
  const onFail = useCallback(() => {
    setFailed(true);
  }, []);

  // Right after a search the map is still on its way to it: until then, list all of the matches.
  const wanted = failed ? null : (picked ?? (inView?.of === onMap ? inView.ids : null));
  // All of the matches are on screen: those with no address belong in the list too.
  const everything = !wanted || (!picked && onMap.every(({ id }) => wanted.has(id)));
  const listed = everything ? found : onMap.filter(({ id }) => wanted.has(id));

  const heading = picked
    ? `${places(listed.length)} here`
    : everything
      ? places(listed.length)
      : `${places(listed.length)} in this part of the map`;

  return (
    <section id="map" aria-label="Map of places" className="scroll-mt-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_20rem]">
        <label className="block">
          <span className="mb-1 block font-bold">Town, state, country or name</span>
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
                setPicked(null);
              }}
              placeholder="For example, Colorado"
              className="h-12 w-full rounded-xl border border-grey bg-paper pr-3 pl-11 text-[1.0625rem] placeholder:text-ink2"
            />
          </span>
        </label>
        <label className="block">
          <span className="mb-1 block font-bold">Sport</span>
          <span className="relative block">
            <select
              value={sport ?? ''}
              onChange={(event) => {
                const { value } = event.target;
                setPicked(null);
                onSport(isSport(value) ? value : null);
              }}
              className="h-12 w-full appearance-none rounded-xl border border-grey bg-paper pr-10 pl-3.5 text-[1.0625rem]"
            >
              <option value="">All sports ({ORGANIZATIONS.length})</option>
              {COUNTED_SPORTS.map(({ id, name, count }) => (
                <option key={id} value={id}>
                  {name} ({count})
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-3 h-5 w-5 -translate-y-1/2 text-ink2"
            />
          </span>
        </label>
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-paper lg:grid lg:h-[35rem] lg:grid-cols-[1fr_23rem]">
        {!failed && (
          <div className="h-[21rem] bg-tint sm:h-[26rem] lg:h-full">
            <Suspense fallback={<p className="p-4 text-ink2">Loading the map…</p>}>
              <WikiMap places={onMap} onView={onView} onPick={onPick} onFail={onFail} />
            </Suspense>
          </div>
        )}
        <div
          className={`flex min-h-0 flex-col border-line border-t lg:border-t-0 ${failed ? 'lg:col-span-2' : 'lg:border-l'}`}
        >
          <div
            ref={list}
            className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 border-line border-b px-4 py-2"
          >
            <h2 aria-live="polite" className="font-bold text-[1.125rem]">
              {heading}
            </h2>
            {picked && (
              <button
                type="button"
                onClick={() => {
                  setPicked(null);
                  setShown(FEW);
                }}
                className="min-h-11 font-bold text-emphasis underline underline-offset-2"
              >
                Show the others
              </button>
            )}
          </div>
          {failed && <p className="px-4 pt-3">The map did not load. Here is everything on it.</p>}
          {listed.length === 0 ? (
            <p className="px-4 py-5">
              {found.length === 0
                ? 'Nothing found. Try another word, or all sports.'
                : 'Nothing in this part of the map. Zoom out or move it to see more.'}
            </p>
          ) : (
            // Scrolls by keyboard through the links inside it.
            <div className="min-h-0 lg:overflow-y-auto">
              <ul>
                {listed.slice(0, shown).map((organization) => (
                  <Row key={organization.id} organization={organization} sport={sport} />
                ))}
              </ul>
              {listed.length > shown && (
                <div className="border-line border-t p-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShown(shown + MORE);
                    }}
                    className="min-h-12 w-full rounded-full border-2 border-emphasis px-4 font-bold text-emphasis hover:bg-tint"
                  >
                    Show {Math.min(MORE, listed.length - shown)} more
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {elsewhere > 0 && !failed && (
        <p className="mt-2 text-[0.9375rem] text-ink2">
          {places(elsewhere)} {elsewhere === 1 ? 'has' : 'have'} no address yet, so{' '}
          {elsewhere === 1 ? 'it is' : 'they are'} only in the list.
        </p>
      )}
    </section>
  );
}
