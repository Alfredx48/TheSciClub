import { ChevronDown, ExternalLink, Search } from 'lucide-react';
import { Fragment, lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import {
  byOrganization,
  COUNTED_SPORTS,
  isPlaced,
  matching,
  type Organization,
  PLACE_COUNT,
  type Place,
  type Placed,
  townOf,
} from './organizations';
import { isSport, type SportId, sportName } from './sports';

// The map's code is far bigger than the rest of the page, so the page is there first.
const WikiMap = lazy(() => import('./map').then(({ WikiMap }) => ({ default: WikiMap })));

const FEW = 6;
const MORE = 20;
/** Sports named for each place in the list. */
const NAMED = 3;
/** Places named for each organization in the list. */
const PLACES_NAMED = 4;
const places = (n: number) => (n === 1 ? '1 place' : `${n} places`);
const organizations = (n: number) => (n === 1 ? '1 organization' : `${n} organizations`);

/** A place's first few sports, the one looked for before the others. */
function sportsLine(sports: readonly SportId[], first: SportId | null): string {
  const names = sports.toSorted((a, b) => Number(b === first) - Number(a === first)).map(sportName);
  return names.length > NAMED + 1
    ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more`
    : names.join(', ');
}

const LINK = 'font-bold text-emphasis underline underline-offset-2';

const OwnWebsite = () => (
  <ExternalLink
    role="img"
    aria-label="Opens their own website"
    className="ml-1.5 inline h-4 w-4 align-[-2px] text-ink2"
  />
);

/** One of several places: its name and town, and which of the organization's programs are there. */
function PlaceLine({ place }: { place: Place }) {
  const label = [place.name, townOf(place)].filter(Boolean).join(', ');
  const { programs = [] } = place;
  return (
    <>
      {place.wiki ? (
        <a href={place.wiki} className="text-ink underline underline-offset-2">
          {label}
        </a>
      ) : (
        label
      )}
      {programs.length > 0 && (
        <span className="block text-[0.9375rem] text-ink2">
          {programs.map(({ name, link, note }, n) => (
            <Fragment key={name}>
              {n > 0 && (programs[n - 1]?.note ? '. ' : ', ')}
              {link ? (
                <a href={link} className="underline underline-offset-2">
                  {name}
                </a>
              ) : (
                name
              )}
              {note && `. ${note}`}
            </Fragment>
          ))}
        </span>
      )}
    </>
  );
}

interface RowProps {
  organization: Organization;
  /** Those of its places that are listed now. */
  here: readonly Place[];
  sport: SportId | null;
  /** Shows all of its places on the map. Null when they are what is shown. */
  onAll: (() => void) | null;
}

function Row({ organization, here, sport, onAll }: RowProps) {
  const { name, website, wiki, places: all } = organization;
  const sports = [...new Set(here.flatMap((place) => place.sports))];
  const line = sports.length > 0 && (
    <span className="block text-[0.9375rem] text-ink2">{sportsLine(sports, sport)}</span>
  );
  const [first] = here;
  if (all.length === 1 && first) {
    const where = [first.name, townOf(first)].filter(Boolean).join(', ');
    const notes = (first.programs ?? []).flatMap(({ note }) => note ?? []);
    return (
      <li className="border-line border-b last:border-b-0">
        <a
          href={wiki ?? website}
          className="block px-4 py-3 text-ink hover:bg-tint focus-visible:outline-offset-[-3px]"
        >
          <span className={LINK}>{name}</span>
          {!wiki && <OwnWebsite />}
          {where && <span className="block">{where}</span>}
          {line}
          {notes.map((note) => (
            <span key={note} className="block text-[0.9375rem] text-ink2">
              {note}
            </span>
          ))}
        </a>
      </li>
    );
  }
  // Shown alone, all of its places are listed.
  const named = here.slice(0, onAll && here.length > PLACES_NAMED + 1 ? PLACES_NAMED : undefined);
  return (
    <li className="border-line border-b px-4 py-3 last:border-b-0">
      <a href={wiki ?? website} className={LINK}>
        {name}
      </a>
      {!wiki && <OwnWebsite />}
      <ul className="mt-0.5">
        {named.map((place) => (
          <li key={place.id} className="py-0.5">
            <PlaceLine place={place} />
          </li>
        ))}
        {named.length < here.length && <li>and {here.length - named.length} more</li>}
      </ul>
      {here.every(({ programs }) => !programs) && line}
      {onAll && (
        <button type="button" onClick={onAll} className={`${LINK} min-h-11`}>
          See all {all.filter(isPlaced).length} places
        </button>
      )}
    </li>
  );
}

interface View {
  ids: ReadonlySet<string>;
  of: readonly Placed[];
}

/** The map of every place, what narrows it, and the same places as a list. */
export function Find({ sport: always }: { /** Null to offer them all. */ sport: SportId | null }) {
  const [sport, onSport] = useState(always);
  const [words, setWords] = useState('');
  const [inView, setInView] = useState<View | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(FEW);
  /** One organization, with all of its places, in place of what was searched for. */
  const [only, setOnly] = useState<Organization | null>(null);

  const list = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);

  const found = useMemo(() => {
    const matches = matching(sport, words);
    // One organization's places, those that were searched for before the others.
    return only
      ? [...new Set([...matches, ...only.places])].filter((o) => o.organization === only)
      : matches;
  }, [only, sport, words]);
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

  const grouped = byOrganization(listed);
  const count = places(listed.filter(isPlaced).length);
  const heading = picked
    ? `${count} here`
    : everything
      ? count
      : `${count} in this part of the map`;

  return (
    <section ref={section} id="map" aria-label="Map of places" className="scroll-mt-4">
      <div className={`grid gap-3 ${always ? '' : 'sm:grid-cols-[1fr_20rem]'}`}>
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
                setOnly(null);
              }}
              placeholder="For example, Colorado"
              className="h-12 w-full rounded-xl border border-grey bg-paper pr-3 pl-11 text-[1.0625rem] placeholder:text-ink2"
            />
          </span>
        </label>
        {!always && (
          <label className="block">
            <span className="mb-1 block font-bold">Sport</span>
            <span className="relative block">
              <select
                value={sport ?? ''}
                onChange={(event) => {
                  const { value } = event.target;
                  setPicked(null);
                  setOnly(null);
                  onSport(isSport(value) ? value : null);
                }}
                className="h-12 w-full appearance-none rounded-xl border border-grey bg-paper pr-10 pl-3.5 text-[1.0625rem]"
              >
                <option value="">All sports ({PLACE_COUNT})</option>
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
        )}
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
            className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-3 border-line border-b px-4 py-2"
          >
            <h2 aria-live="polite" className="font-bold text-[1.125rem]">
              {heading}
              {listed.length > 0 && !only && (
                <span className="block font-normal text-[0.9375rem] text-ink2">
                  {organizations(grouped.length)}
                </span>
              )}
            </h2>
            {(picked ?? only) && (
              <button
                type="button"
                onClick={() => {
                  setPicked(null);
                  setOnly(null);
                  setShown(FEW);
                }}
                className="min-h-11 font-bold text-emphasis underline underline-offset-2"
              >
                {words.trim() || sport !== always ? 'Back to your search' : 'Back to all places'}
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
                {grouped.slice(0, shown).map(([organization, here]) => (
                  <Row
                    key={organization.id}
                    organization={organization}
                    here={here}
                    sport={sport}
                    onAll={
                      only
                        ? null
                        : () => {
                            setOnly(organization);
                            setPicked(null);
                            section.current?.scrollIntoView();
                          }
                    }
                  />
                ))}
              </ul>
              {grouped.length > shown && (
                <div className="border-line border-t p-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShown(shown + MORE);
                    }}
                    className="min-h-12 w-full rounded-full border-2 border-emphasis px-4 font-bold text-emphasis hover:bg-tint"
                  >
                    Show {Math.min(MORE, grouped.length - shown)} more
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {elsewhere > 0 && !failed && (
        <p className="mt-2 text-[0.9375rem] text-ink2">
          {elsewhere === 1 ? '1 more has' : `${elsewhere} more have`} no address yet.{' '}
          {elsewhere === 1 ? 'It is' : 'They are'} in the list, not on the map or in the count.
        </p>
      )}
    </section>
  );
}
