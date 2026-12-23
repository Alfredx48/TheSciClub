import { ChevronDown, Search, Wrench } from 'lucide-react';
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SeveralSports } from './icons';
import { WikiMap } from './lazy-map';
import type { Camera } from './map';
import { apart, aroundSpot, useNear } from './near';
import {
  byOrganization,
  COUNTED_SPORTS,
  isPlaced,
  type Kind,
  MAKER_COUNT,
  MAKERS,
  matching,
  ORGANIZATIONS,
  type Organization,
  type Place,
  type Placed,
  pageOf,
  shownPlaces,
  townOf,
} from './organizations';
import { type Region, remember, remembered } from './remembered';
import { PageLink } from './shell';
import { HANDCYCLING_ONLY, isSport, SPORTS, type SportId, sportName } from './sports';
import { useVisit } from './visit';

const FEW = 6;
const MORE = 20;
/** Sports named for each place in the list. */
const NAMED = 3;
/** Places named for each organization in the list. */
const PLACES_NAMED = 4;
const places = (n: number) => (n === 1 ? '1 place' : `${n} places`);
const organizations = (n: number) => (n === 1 ? '1 organization' : `${n} organizations`);

interface SportsProps {
  sports: readonly SportId[];
  kind: Kind;
  /** Null where the map is always of one sport: then it opens the one that can show any. */
  onSport: ((sport: SportId | null) => void) | null;
}

/** An organization's first few sports, the one looked for before the others. Each narrows the map. */
function Sports({ sports, kind, onSport }: SportsProps) {
  const sorted = sports.toSorted((a, b) => Number(b === kind) - Number(a === kind));
  const named = sorted.length > NAMED + 1 ? sorted.slice(0, NAMED) : sorted;
  const chip = 'flex min-h-10 items-center rounded-full px-3.5 font-bold text-[0.9375rem]';
  return (
    <ul className="mt-1.5 flex flex-wrap items-center gap-2">
      {named.map((sport) => {
        const on = sport === kind;
        const look = `${chip} ${on ? 'bg-navy text-white' : 'bg-tint text-emphasis hover:underline'}`;
        return (
          <li key={sport}>
            {onSport ? (
              <button
                type="button"
                aria-pressed={on}
                onClick={() => {
                  onSport(on ? null : sport);
                }}
                className={look}
              >
                {sportName(sport)}
              </button>
            ) : (
              <PageLink page={`map=${sport}`} part="#map" className={look}>
                {sportName(sport)}
              </PageLink>
            )}
          </li>
        );
      })}
      {named.length < sorted.length && (
        <li className="text-[0.9375rem] text-ink2">and {sorted.length - named.length} more</li>
      )}
    </ul>
  );
}

const LINK = 'font-bold text-emphasis underline underline-offset-2';

/** One of several places: its name and town, and which of the organization's programs are there. */
function PlaceLine({ place }: { place: Place }) {
  const { programs = [] } = place;
  return (
    <>
      {[place.name, townOf(place)].filter(Boolean).join(', ')}
      {programs.length > 0 && (
        <span className="block text-[0.9375rem] text-ink2">
          {programs.map(({ name, note }, n) => (
            <Fragment key={name}>
              {n > 0 && (programs[n - 1]?.note ? '. ' : ', ')}
              {name}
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
  kind: Kind;
  onSport: SportsProps['onSport'];
  /** Shows all of its places on the map. Null when they are what is shown. */
  onAll: (() => void) | null;
}

function Row({ organization, here, kind, onSport, onAll }: RowProps) {
  const { name, makes = [] } = organization;
  const all = shownPlaces(organization);
  const page = pageOf(organization);
  // On a page about one sport, only the others are news.
  const sports = [...new Set(here.flatMap((place) => place.sports))].filter(
    (sport) => onSport !== null || sport !== kind,
  );
  const line =
    sports.length > 0 && !ONE_SPORT ? (
      <Sports sports={sports} kind={kind} onSport={onSport} />
    ) : (
      makes.length > 0 && <p className="text-[0.9375rem] text-ink2">{makes.join(', ')}</p>
    );
  const [first] = here;
  if (all.length === 1 && first) {
    const where = [first.name, townOf(first)].filter(Boolean).join(', ');
    const notes = (first.programs ?? []).flatMap(({ note }) => note ?? []);
    return (
      <li className="border-line border-b px-4 py-3 last:border-b-0">
        <PageLink page={page} className="-mt-1 block pt-1 text-ink">
          <span className={LINK}>{name}</span>
          {where && <span className="block">{where}</span>}
        </PageLink>
        {notes.map((note) => (
          <p key={note} className="text-[0.9375rem] text-ink2">
            {note}
          </p>
        ))}
        {line}
      </li>
    );
  }
  // Shown alone, all of its places are listed.
  const named = here.slice(0, onAll && here.length > PLACES_NAMED + 1 ? PLACES_NAMED : undefined);
  return (
    <li className="border-line border-b px-4 py-3 last:border-b-0">
      <PageLink page={page} className={LINK}>
        {name}
      </PageLink>
      <ul className="mt-0.5">
        {named.map((place) => (
          <li key={place.id} className="py-0.5">
            <PlaceLine place={place} />
          </li>
        ))}
        {named.length < here.length && <li>and {here.length - named.length} more</li>}
      </ul>
      {line}
      {onAll && (
        <button type="button" onClick={onAll} className={`${LINK} min-h-11`}>
          See all {all.filter(isPlaced).length} places
        </button>
      )}
    </li>
  );
}

/** While there is a guide for one sport only, there is no sport to choose. */
const ONE_SPORT = COUNTED_SPORTS.length === 1;
const EVERY = [...ORGANIZATIONS, ...MAKERS];
const LOADING = <p className="p-4 text-ink2">Loading the map…</p>;
/** The corners of the United States without Alaska and Hawaii, and up to Calgary: where the map opens. */
const LOWER_48 = [
  { latitude: 24.5, longitude: -125 },
  { latitude: 51.5, longitude: -66.9 },
];
const REGIONS: readonly { is: Region; name: string }[] = [
  { is: 'near', name: 'Near me' },
  { is: 'usa', name: 'USA' },
  { is: 'world', name: 'World' },
];
const nameOf = (place: Place) => place.organization.name;

interface View {
  ids: ReadonlySet<string>;
  of: readonly Placed[];
  camera: Camera;
}

interface FindProps {
  /** Null to offer them all. */
  kind: Kind;
  /** Of all of them, the one to begin with. */
  first?: Kind;
}

/** The map of every place, what narrows it, and the same places as a list. */
export function Find({ kind: always, first = always }: FindProps) {
  const [before] = useState(remembered);
  // With one sport shown, that sport is everything there is.
  const [kind, setKind] = useState(
    before ? before.kind : !always && ONE_SPORT && isSport(first) ? null : first,
  );
  const [words, setWords] = useState(before?.words ?? '');
  const near = useNear();
  /** The makers are few and far apart. A new object each time, to go back to where the map was moved from. */
  const [region, setRegion] = useState<{ is: Region }>({
    is: before?.region ?? (always === 'makers' ? 'world' : 'usa'),
  });
  const [inView, setInView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(before?.shown ?? FEW);
  /** One organization, with all of its places, in place of what was searched for. */
  const [only, setOnly] = useState<Organization | null>(
    () => EVERY.find(({ id }) => id === before?.only) ?? null,
  );

  const section = useRef<HTMLElement>(null);
  /** The map fills the screen. */
  const [full, setFull] = useState(before?.full ?? false);
  useEffect(() => {
    if (!full) return;
    const away = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFull(false);
    };
    window.addEventListener('keydown', away);
    // The page under it stays where it was.
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', away);
      document.body.style.overflow = overflow;
    };
  }, [full]);

  const found = useMemo(() => {
    const matches = matching(kind, words);
    // One organization's places, those that were searched for before the others.
    return only
      ? [...new Set([...matches, ...shownPlaces(only)])].filter((o) => o.organization === only)
      : matches;
  }, [only, kind, words]);
  const onMap = useMemo(() => found.filter(isPlaced), [found]);
  // What was searched for is shown wherever it is.
  const searched = only !== null || words.trim() !== '';
  const focus = useMemo(() => {
    if (searched || region.is === 'world') return [...onMap];
    return region.is === 'near' && near ? aroundSpot(near, onMap) : LOWER_48;
  }, [searched, region, near, onMap]);
  const [visit, choices] = useVisit(onMap);
  const elsewhere = found.length - onMap.length;
  const makersToo = kind !== 'makers' && found.some(({ maker }) => maker);

  // Come back to, the list is as long as it was.
  const returning = useRef(before !== null);
  const onView = useCallback((ids: string[], of: readonly Placed[], camera: Camera) => {
    setInView({ ids: new Set(ids), of, camera });
    if (!returning.current) setShown(FEW);
    returning.current = false;
  }, []);
  const camera = inView?.camera ?? before?.camera ?? null;
  useEffect(() => {
    remember({ kind, words, region: region.is, only: only?.id ?? null, shown, camera, full });
  }, [kind, words, region, only, shown, camera, full]);
  const onFail = useCallback(() => {
    setFailed(true);
  }, []);

  // Right after a search the map is still on its way to it: until then, list all of the matches.
  const wanted = !failed && inView?.of === onMap ? inView.ids : null;
  // All of the matches are on screen: those with no address belong in the list too.
  const everything = !wanted || onMap.every(({ id }) => wanted.has(id));
  const listed = everything ? found : onMap.filter(({ id }) => wanted.has(id));
  // Those nearest to the visitor come first.
  const inOrder =
    near && !searched && !everything
      ? onMap.filter(({ id }) => wanted.has(id)).toSorted((a, b) => apart(near, a) - apart(near, b))
      : listed;

  const grouped = byOrganization(inOrder);
  const onIt = listed.filter(isPlaced);
  const makers = onIt.filter(({ maker }) => maker).length;
  const count = onIt.length - makers;
  const others = grouped.filter(([{ makes }]) => !makes).length;
  const counts = [
    (count > 0 || makers === 0) && places(count),
    makers > 0 && (makers === 1 ? '1 maker' : `${makers} makers`),
  ].filter(Boolean);
  const heading = `${counts.join(' and ')}${everything ? '' : ' in this part of the map'}`;

  // The key under the map: the one sport's icon, or the one for several.
  const one = SPORTS.find(({ id }) => id === (HANDCYCLING_ONLY ? 'cycling' : kind));
  const OneIcon = one?.icon ?? SeveralSports;

  const pickSport = (sport: SportId | null) => {
    setKind(sport);
    setOnly(null);
    section.current?.scrollIntoView();
  };

  return (
    <section ref={section} id="map" aria-label="Map of places" className="scroll-mt-4">
      <div className={`grid gap-3 ${always ? '' : 'sm:grid-cols-[1fr_20rem]'}`}>
        <label className="block">
          <span className="mb-1 block font-bold">
            {always === 'makers' ? 'Town, country, name or model' : 'Town, state, country or name'}
          </span>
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
                setOnly(null);
              }}
              placeholder={`For example, ${always === 'makers' ? 'Bowhead' : 'Colorado'}`}
              className="h-12 w-full rounded-xl border border-grey bg-paper pr-3 pl-11 text-[1.0625rem] placeholder:text-ink2"
            />
          </span>
        </label>
        {!always && (
          <label className="block">
            <span className="mb-1 block font-bold">Show</span>
            <span className="relative block">
              <select
                value={kind ?? ''}
                onChange={(event) => {
                  const { value } = event.target;
                  setOnly(null);
                  setKind(isSport(value) || value === 'makers' ? value : null);
                }}
                className="h-12 w-full appearance-none rounded-xl border border-grey bg-paper pr-10 pl-3.5 text-[1.0625rem]"
              >
                <option value="">Everything</option>
                <option value="makers">
                  {HANDCYCLING_ONLY ? 'Handcycle' : 'Equipment'} makers ({MAKER_COUNT})
                </option>
                {(ONE_SPORT ? [] : COUNTED_SPORTS).map(({ id, name, count }) => (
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
          // On a phone the map is the whole of it, tall, with no list under it (2026-12-23).
          <div
            className={
              full
                ? 'fixed inset-0 z-50 bg-tint pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]'
                : 'relative h-[min(70svh,36rem)] bg-tint sm:h-[26rem] lg:h-full'
            }
          >
            <Suspense fallback={LOADING}>
              <WikiMap
                places={onMap}
                sport={isSport(kind) ? kind : null}
                focus={focus}
                camera={before?.camera ?? null}
                onView={onView}
                onPick={visit}
                labelOf={nameOf}
                onFail={onFail}
                full={full}
                onFull={setFull}
              />
              {!searched && (
                <div
                  className={`absolute left-3 flex rounded-full ${full ? 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))]' : 'bottom-3'} border border-line bg-paper p-0.5 shadow`}
                >
                  {REGIONS.filter((one) => one.is !== 'near' || near).map((one) => (
                    <button
                      key={one.is}
                      type="button"
                      aria-pressed={one.is === region.is}
                      onClick={() => {
                        setRegion({ is: one.is });
                      }}
                      className={`min-h-11 min-w-11 rounded-full px-3.5 font-bold ${one.is === region.is ? 'bg-navy text-white' : 'text-emphasis hover:bg-tint'}`}
                    >
                      {one.name}
                    </button>
                  ))}
                </div>
              )}
            </Suspense>
          </div>
        )}
        <div
          className={`flex min-h-0 flex-col border-line border-t lg:border-t-0 ${failed ? 'lg:col-span-2' : `${only ? '' : 'max-sm:hidden'} lg:border-l`}`}
        >
          <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-3 border-line border-b px-4 py-2">
            <h2 aria-live="polite" className="font-bold text-[1.125rem]">
              {heading}
              {others > 0 && !only && (
                <span className="block font-normal text-[0.9375rem] text-ink2">
                  {organizations(others)}
                </span>
              )}
            </h2>
            {only && (
              <button
                type="button"
                onClick={() => {
                  setOnly(null);
                  setShown(FEW);
                }}
                className="min-h-11 font-bold text-emphasis underline underline-offset-2"
              >
                {words.trim() || kind !== always ? 'Back to your search' : 'Back to all places'}
              </button>
            )}
          </div>
          {failed && <p className="px-4 pt-3">The map did not load. Here is everything on it.</p>}
          {listed.length === 0 ? (
            <p className="px-4 py-5">
              {found.length === 0
                ? 'Nothing found. Try another word, or show everything.'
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
                    kind={kind}
                    onSport={always ? null : pickSport}
                    onAll={
                      only
                        ? null
                        : () => {
                            setOnly(organization);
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
      {choices}
      {!failed && (
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1">
          {makersToo && (
            <>
              <p className="flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-navy text-white">
                  <OneIcon className="h-[1.125rem] max-w-5" />
                </span>
                {one ? 'Somewhere to go' : 'Several sports in one place'}
              </p>
              <p className="flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-gold text-navy">
                  <Wrench aria-hidden="true" className="h-4 w-4" />
                </span>
                Makes {HANDCYCLING_ONLY ? 'handcycles' : 'equipment'}
              </p>
              {!always && kind === null && (
                <button
                  type="button"
                  onClick={() => {
                    setKind('makers');
                    setOnly(null);
                  }}
                  className={`${LINK} min-h-11`}
                >
                  See only the makers
                </button>
              )}
            </>
          )}
          {!always && isSport(kind) && (
            <PageLink page={`sport=${kind}`} className={`${LINK} flex min-h-11 items-center`}>
              {sportName(kind)}: camps, grants and more
            </PageLink>
          )}
        </div>
      )}
      {elsewhere > 0 && everything && !failed && (
        <p className="mt-2 text-[0.9375rem] text-ink2">
          {elsewhere === 1 ? '1 more has' : `${elsewhere} more have`} no address yet.{' '}
          {elsewhere === 1 ? 'It is' : 'They are'} in the list, not on the map or in the count.
        </p>
      )}
    </section>
  );
}
