import { HandCoins, Minimize2, SlidersHorizontal, Wrench, X } from 'lucide-react';
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ACTIVITIES, type ActivityId } from './activities';
import { COUNTED_SPORTS, countsOfActivity } from './counted-sports';
import { FilterSheet, filtersInWords } from './filter-sheet';
import { askedFor, type Filters, howMany, NO_FILTERS } from './filters';
import { GuideLinks } from './guide-links';
import { guidesFor } from './guide-search';
import { SeveralSports } from './icons';
import { WikiMap } from './lazy-map';
import type { Camera } from './map';
import { MapCredit } from './map-credit';
import { apart, aroundSpot, aroundTown, enoughAround, isNearby, useNear } from './near';
import {
  byOrganization,
  isPlaced,
  type Kind,
  MAKERS,
  type Organization,
  type Place,
  type Placed,
  pageOf,
  shownPlaces,
  townOf,
} from './organization';
import type * as Known from './organization-filters';
import { matching, ONLY_FUNDERS, ORGANIZATIONS } from './organizations';
import { GREEN } from './pins';
import { type Region, remember, remembered } from './remembered';
import { SearchField } from './search-field';
import { PageLink, SkipTo } from './shell';
import { sportIn } from './sport-words';
import { HANDCYCLING_ONLY, isSport, SPORTS, type SportId, sportName } from './sports';
import { ViewSwitch } from './view-switch';
import { useVisit } from './visit';
import { useWhere } from './where';

const FEW = 6;
const MORE = 20;
/** Guides and equipment shown for a search. */
const GUIDES = 3;
/** Sports named for each place in the list. */
const NAMED = 3;
/** Places named for each organization in the list. */
const PLACES_NAMED = 4;
/** The full screen list is no wider than is easy to read. */
const IN_FULL = 'mx-auto w-full max-w-3xl';
const count = (n: number) => n.toLocaleString('en-US');
const places = (n: number) => (n === 1 ? '1 place' : `${count(n)} places`);
const organizations = (n: number) => (n === 1 ? '1 organization' : `${count(n)} organizations`);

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
        <li className="text-[0.9375rem] text-ink2">
          and {sorted.length - named.length} more sports
        </li>
      )}
    </ul>
  );
}

const LINK = 'font-bold text-emphasis underline underline-offset-2';

/** Its name, where that is not the organization's own, and its town. */
const whereOf = (place: Place) =>
  [place.name !== place.organization.name && place.name, townOf(place)].filter(Boolean).join(', ');

/** One of several places: its name and town, and which of the organization's programs are there. */
function PlaceLine({ place }: { place: Place }) {
  const { programs = [] } = place;
  return (
    <>
      {whereOf(place)}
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
  /** Without its other sports: on the page of one game they looked like what was found. */
  plain: boolean;
  /** Shows all of its places on the map. Null when they are what is shown. */
  onAll: (() => void) | null;
}

function Row({ organization, here, kind, onSport, plain, onAll }: RowProps) {
  const { name, makes = [] } = organization;
  const all = shownPlaces(organization);
  const page = pageOf(organization);
  // On a page about one sport, only the others are news.
  const sports = plain
    ? []
    : [...new Set(here.flatMap((place) => place.sports))].filter(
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
    const where = whereOf(first);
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
        {named.length < here.length && <li>and {here.length - named.length} more places</li>}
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
const EVERY = [...ORGANIZATIONS, ...MAKERS, ...ONLY_FUNDERS];
const LOADING = <p className="p-4 text-ink2">Loading the map…</p>;
/**
 * The corners of the United States without Alaska and Hawaii, and up to Calgary: where the map
 * opens, unless enough is near the visitor.
 */
const LOWER_48 = [
  { latitude: 24.5, longitude: -125 },
  { latitude: 51.5, longitude: -66.9 },
];
const REGIONS: readonly { is: Region; name: string }[] = [
  { is: 'near', name: 'Near me' },
  { is: 'usa', name: 'USA' },
  { is: 'world', name: 'World' },
];
const goTo = (is: Region | null) => ({ is, usa: [...LOWER_48] });
const nameOf = (place: Place) => place.organization.name;

/** What the filters need to know, kept once it has come, so that Back has it from the start. */
let knownNow: typeof Known | null = null;

interface View {
  ids: ReadonlySet<string>;
  of: readonly Placed[];
  camera: Camera;
}

export interface FindProps {
  /** Null to offer them all. */
  kind: Kind;
  /** Of all of them, the one to begin with. */
  first?: Kind;
  /** Only who has this one of the sport's activities, such as wheelchair basketball. */
  activity?: ActivityId | undefined;
}

/** The map of every place, what narrows it, and the same places as a list. */
export function Find({ kind: always, first = always, activity }: FindProps) {
  const [before] = useState(remembered);
  // With one sport shown, that sport is everything there is.
  const [kind, setKind] = useState(
    before ? before.kind : !always && ONE_SPORT && isSport(first) ? null : first,
  );
  const [words, setWords] = useState(before?.words ?? '');
  const near = useNear(before?.near);
  /** Null until one is chosen. New corners each time, to go back to where the map was moved from. */
  const [region, setRegion] = useState(() => goTo(before?.region ?? null));
  /** By what the page began with, so that a filter does not change it. The makers are few and far apart. */
  const opensOn = useMemo<Region>(() => {
    if (near && enoughAround(near, matching(first, '', activity))) return 'near';
    return always === 'makers' || (activity && countsOfActivity(activity).inUsa < FEW)
      ? 'world'
      : 'usa';
  }, [near, first, always, activity]);
  const shownRegion = region.is ?? opensOn;
  const [inView, setInView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(before?.shown ?? FEW);
  /** One organization, with all of its places, in place of what was searched for. */
  const [only, setOnly] = useState<Organization | null>(
    () => EVERY.find(({ id }) => id === before?.only) ?? null,
  );

  const [filters, setFilters] = useState<Filters>(before?.filters ?? NO_FILTERS);
  const filtering = howMany(filters);
  const asked = askedFor(filters);
  const on = filtering + (!always && kind !== null ? 1 : 0);
  const [choosing, setChoosing] = useState(false);
  const [known, setKnown] = useState(knownNow);
  const needed = choosing || filtering > 0;
  useEffect(() => {
    if (!needed || known) return;
    let gone = false;
    import('./organization-filters').then(
      (come) => {
        knownNow = come;
        if (!gone) setKnown(come);
      },
      () => {
        // Without it nothing can be filtered: everything is shown again.
        if (gone) return;
        setChoosing(false);
        setFilters(NO_FILTERS);
      },
    );
    return () => {
      gone = true;
    };
  }, [needed, known]);

  const section = useRef<HTMLElement>(null);
  /** The list in place of the map, where there is no room for both: on a phone, and on the full screen. */
  const [asList, setAsList] = useState(before?.asList ?? false);
  const switched = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  /** The map fills the screen. */
  const [full, setFull] = useState(before?.full ?? false);
  useEffect(() => {
    if (!full) return;
    const away = (event: KeyboardEvent) => {
      // Escape closes what is open over the map first.
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setFull(false);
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

  const where = useWhere(words, kind, near, before?.where);
  const { asking } = where;
  /** Named in the search. Everything stays on the map then, which goes there. */
  const town = only ? null : where.town;
  const all = useMemo(() => matching(kind, asking, activity), [kind, asking, activity]);
  const found = useMemo(() => {
    const matches =
      filtering > 0 && known
        ? all.filter(
            // Makers and grants are neither clubs nor asked for anything.
            ({ maker, office, organization }) =>
              maker || office ? asked === 0 : known.passes(organization, kind, filters),
          )
        : all;
    // One organization's places, those that were searched for before the others.
    return only
      ? [...new Set([...matches, ...shownPlaces(only)])].filter((o) => o.organization === only)
      : matches;
  }, [only, all, kind, filtering, asked, filters, known]);
  const onMap = useMemo(() => found.filter(isPlaced), [found]);
  // What was searched for is shown wherever it is.
  const meant = useMemo(
    () => (kind === 'makers' || kind === 'grants' ? null : sportIn(asking)),
    [kind, asking],
  );
  // A sport by itself is all over: the map stays where it is.
  const everywhere = meant !== null && meant.rest === '' && !only && !town;
  const searched = only !== null || (words.trim() !== '' && !everywhere);
  const guides = useMemo(() => (kind === 'makers' ? [] : guidesFor(words)), [kind, words]);
  const spot = shownRegion === 'near' ? near : null;
  // Where the map stays the same for whatever is on it, a filter does not move it.
  const spots = searched || shownRegion === 'world' || spot ? onMap : null;
  const { usa } = region;
  const focus = useMemo(() => {
    if (town) return aroundTown(town, onMap);
    if (!spots) return usa;
    return spot && !searched ? aroundSpot(spot, spots) : [...spots];
  }, [searched, usa, spot, spots, town, onMap]);
  const inWords = useMemo(
    () =>
      filtering > 0 && known
        ? filtersInWords(
            filters,
            known,
            byOrganization(all.filter(({ maker, office }) => !maker && !office)).map(
              ([one]) => one,
            ),
            kind,
          )
        : null,
    [filtering, filters, known, all, kind],
  );
  const [visit, choices] = useVisit(onMap);
  const elsewhere = found.length - onMap.length;
  const makersToo = kind !== 'makers' && found.some(({ maker }) => maker);
  const grantsToo = found.some(({ grants }) => grants);

  // Come back to, the list is as long as it was.
  const returning = useRef(before !== null);
  const onView = useCallback((ids: string[], of: readonly Placed[], camera: Camera) => {
    setInView({ ids: new Set(ids), of, camera });
    if (!returning.current) setShown(FEW);
    returning.current = false;
  }, []);
  const camera = inView?.camera ?? before?.camera ?? null;
  useEffect(() => {
    remember({
      kind,
      filters,
      words,
      region: shownRegion,
      near,
      where: where.town ? where : undefined,
      only: only?.id ?? null,
      shown,
      camera,
      full,
      asList,
    });
  }, [kind, filters, words, shownRegion, near, where, only, shown, camera, full, asList]);
  const onFail = useCallback(() => {
    setFailed(true);
  }, []);

  // Right after a search the map is still on its way to it: until then, list all of the matches.
  const wanted = !failed && inView?.of === onMap ? inView.ids : null;
  // What was just chosen may be far from where the map is: then it goes to all of it.
  const chosen = useRef(false);
  const noneHere = wanted?.size === 0 && onMap.length > 0;
  useEffect(() => {
    if (!wanted || choosing || !chosen.current) return;
    chosen.current = false;
    if (noneHere) setRegion(goTo('world'));
  }, [wanted, choosing, noneHere]);

  // All of the matches are on screen: those with no address belong in the list too.
  const everything = !wanted || onMap.every(({ id }) => wanted.has(id));
  const listed = everything ? found : onMap.filter(({ id }) => wanted.has(id));
  // Those nearest to the visitor come first, and those with no address last.
  const start = town ?? (searched ? null : near);
  const inOrder = start
    ? [
        ...listed.filter(isPlaced).toSorted((a, b) => apart(start, a) - apart(start, b)),
        ...listed.filter((place) => !isPlaced(place)),
      ]
    : listed;

  const grouped = byOrganization(inOrder);
  const onIt = listed.filter(isPlaced);
  const makers = onIt.filter(({ maker }) => maker).length;
  const givers = byOrganization(onIt.filter(({ grants }) => grants)).length;
  // Who gives grants and runs programs too is counted as both.
  const count =
    kind === 'grants' ? 0 : onIt.filter(({ maker, office }) => !maker && !office).length;
  const others = kind === 'grants' ? 0 : grouped.filter(([one]) => !one.makes && !one.gives).length;
  const giving = givers === 1 ? '1 grant organization' : `${givers} grant organizations`;
  const making = makers === 1 ? '1 maker' : `${makers} makers`;
  const [main = places(0), ...beside] = [
    count > 0 && places(count),
    makers > 0 && making,
    givers > 0 && giving,
  ].filter((words) => words !== false);
  const allFound = byOrganization(town ? onMap.filter((place) => isNearby(town, place)) : found);
  const makersFound = allFound.filter(([{ makes }]) => makes).length;
  const grantsFound = allFound.filter(([one]) => one.gives ?? kind === 'grants').length;
  const othersFound = allFound.length - makersFound - grantsFound;
  const foundWords = [
    othersFound > 0 && organizations(othersFound),
    makersFound > 0 && (makersFound === 1 ? '1 maker' : `${makersFound} makers`),
    grantsFound > 0 &&
      (grantsFound === 1 ? '1 grant organization' : `${grantsFound} grant organizations`),
  ]
    .filter(Boolean)
    .join(' and ');
  const nothing = `${guides.length > 0 ? 'No place found with that name.' : 'Nothing found.'} ${
    on > 0
      ? 'Try another word, or clear the filters.'
      : always === 'makers'
        ? 'Try a town, a country, a maker or a model.'
        : `Try a town, a state, a country, an organization’s name or a sport.`
  }`;
  const heading = `${main}${everything ? '' : ' in this part of the map'}`;
  const under = [others > 0 && !only && organizations(others), ...beside].filter(
    (words) => words !== false,
  );

  // The key under the map: the one sport's icon, or the one for several.
  const shownSport = isSport(kind) ? kind : meant && !only ? meant.sport : null;
  const one = SPORTS.find(({ id }) => id === (HANDCYCLING_ONLY ? 'cycling' : shownSport));
  const OneIcon = one?.icon ?? SeveralSports;

  const toTop = () => {
    if (full) panel.current?.scrollTo(0, 0);
    else section.current?.scrollIntoView();
  };
  const pickSport = (sport: SportId | null) => {
    chosen.current = true;
    setKind(sport);
    setOnly(null);
    toTop();
  };

  const clear = () => {
    chosen.current = true;
    setOnly(null);
    setFilters(NO_FILTERS);
    if (!always) setKind(null);
  };
  const summary = inWords && (
    <>
      <p>
        <span className="font-bold">Filters:</span>{' '}
        {[!always && isSport(kind) && sportName(kind), ...inWords.on].filter(Boolean).join(', ')}
      </p>
      {inWords.leftOut.map(({ list, what, count }) => (
        <p key={list} className="text-[0.9375rem] text-ink2">
          We do not know {what} at {count === 1 ? '1 more' : `${count} more`}.{' '}
          <button
            type="button"
            onClick={() => {
              setFilters({ ...filters, [list]: [...filters[list], 'unknown'] });
            }}
            className={`${LINK} min-h-8`}
          >
            {count === 1 ? 'Show it too' : 'Show them too'}
          </button>
        </p>
      ))}
    </>
  );
  /** On a phone the map stands alone, except about the makers: they are too far apart to browse there. */
  const listOnPhone = always === 'makers' || only !== null;
  const filterButton = always !== 'makers' && (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setChoosing(true);
        }}
        className="flex h-11 items-center gap-2 rounded-full border border-line bg-paper px-4 font-bold text-emphasis shadow hover:bg-tint"
      >
        <SlidersHorizontal aria-hidden="true" className="h-5 w-5" />
        Filters
        {on > 0 && (
          <span className="grid h-6 min-w-6 place-items-center rounded-full bg-navy px-1.5 text-[0.9375rem] text-white">
            {on}
          </span>
        )}
      </button>
      {on > 0 && (
        <button
          type="button"
          onClick={clear}
          className="h-11 rounded-full border border-line bg-paper px-4 font-bold text-emphasis shadow hover:bg-tint"
        >
          Clear
        </button>
      )}
    </>
  );
  // From a tablet up the list is beside or under the map, and so are the makers on a phone.
  const viewSwitch = (full || always !== 'makers') && (
    <div className={full ? '' : 'sm:hidden'}>
      <ViewSwitch asList={asList} onChange={setAsList} pressed={switched} />
    </div>
  );
  /** The list by itself starts longer than beside the map. */
  const atOnce = asList ? Math.max(shown, MORE) : shown;
  const listFull = full && asList;
  const listHere = asList && always !== 'makers';

  const search = (next: string) => {
    setWords(next);
    setOnly(null);
  };
  const example = `For example, ${always === 'makers' ? 'Bowhead' : always ? 'Colorado' : 'Colorado or kayak'}`;
  // "Tennis", and not all of the team and court sports it is one of.
  const lookedFor =
    meant &&
    (ACTIVITIES.find(({ id }) => id === meant.activity)?.name ??
      sportName(meant.sport).toLowerCase());
  const foundLine =
    (words.trim() !== '' || filtering > 0) &&
    (found.length === 0
      ? nothing
      : town && allFound.length === 0
        ? `Nothing near ${townOf(town)} yet. The nearest are on the map.`
        : `Found: ${foundWords}${lookedFor ? ` for ${lookedFor}` : ''}${town ? ` near ${townOf(town)}` : ''}`);

  const mapSearch = (
    <SearchField
      label="Search the map"
      words={words}
      onWords={search}
      placeholder="Search the map"
      className="rounded-full border-line shadow"
    />
  );
  const regions = (
    <div className="flex w-fit rounded-full border border-line bg-paper p-0.5 shadow">
      {REGIONS.filter((one) => one.is !== 'near' || near).map((one) => (
        <button
          key={one.is}
          type="button"
          aria-pressed={one.is === shownRegion}
          onClick={() => {
            setRegion(goTo(one.is));
          }}
          className={`min-h-11 min-w-11 rounded-full px-3.5 font-bold ${one.is === shownRegion ? 'bg-navy text-white' : 'text-emphasis hover:bg-tint'}`}
        >
          {one.name}
        </button>
      ))}
    </div>
  );

  // Under the map where it shows places: over it they looked like all that was found (2026-12-29).
  const guidesFound = guides.length > 0 && (
    <nav aria-label="Guides and equipment for this search" className="mt-3">
      <GuideLinks key={words} found={guides} few={GUIDES} />
    </nav>
  );

  return (
    <section ref={section} id="map" aria-label="Map of places" className="scroll-mt-4">
      <label htmlFor="search" className="mb-1 block font-bold">
        {always === 'makers'
          ? 'Town, country, maker or model'
          : 'Place, organization, sport or equipment'}
      </label>
      <SearchField
        id="search"
        words={words}
        onWords={search}
        placeholder={example}
        className="rounded-xl border-grey"
      />
      {/* What the search found, wherever the map is: with no list under it on a phone, only this says so. */}
      {!failed && foundLine && (words.trim() !== '' || !listOnPhone) && (
        <p
          aria-live="polite"
          className={`mt-3 font-bold ${words.trim() === '' ? 'sm:hidden' : ''}`}
        >
          {foundLine}
        </p>
      )}
      {found.length === 0 && guidesFound}

      <SkipTo id="after-map">Skip the map</SkipTo>
      <div className="relative mt-4 overflow-hidden rounded-2xl border border-line bg-paper lg:grid lg:h-[35rem] lg:grid-cols-[1fr_23rem]">
        {!failed && (
          // On a phone the map is the whole of it, tall, with no list under it (2026-12-23), until
          // the list takes its place (2026-12-29). The map keeps its size then, out of sight: what
          // is listed is what it shows.
          <div
            className={
              full
                ? `${asList ? 'invisible ' : ''}fixed inset-0 z-50 bg-tint pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]`
                : `${listHere ? 'max-sm:invisible max-sm:absolute max-sm:inset-x-0 max-sm:top-0 sm:relative' : 'relative'} ${always === 'makers' ? 'h-72' : 'h-[min(70svh,36rem)]'} bg-tint sm:h-[26rem] lg:h-full`
            }
          >
            <Suspense fallback={LOADING}>
              <WikiMap
                places={onMap}
                sport={shownSport}
                focus={focus}
                camera={before?.camera ?? null}
                onView={onView}
                onPick={visit}
                labelOf={nameOf}
                onFail={onFail}
                full={full}
                onFull={setFull}
              />
              <div
                className={
                  full
                    ? 'pointer-events-none absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-[4.25rem] left-3 grid max-w-md gap-2 *:pointer-events-auto *:justify-self-start'
                    : 'absolute top-3 right-[4.25rem] left-3'
                }
              >
                {/* The page's own box is under the map. */}
                {full && <div className="w-full">{mapSearch}</div>}
                <div className="flex flex-wrap items-center gap-2">
                  {filterButton}
                  {!asList && viewSwitch}
                </div>
                {full && only && (
                  <button
                    type="button"
                    onClick={() => {
                      setOnly(null);
                    }}
                    className="flex min-h-11 items-center gap-2 rounded-3xl border border-line bg-paper py-2 pr-3 pl-4 text-left font-bold text-emphasis shadow hover:bg-tint"
                  >
                    <span>Showing only {only.name}</span>
                    <X aria-label="Show the others too" className="h-5 w-5 shrink-0" />
                  </button>
                )}
                {/* What was found is on the map: only an empty one says so. */}
                {full && !only && found.length === 0 && (
                  <p
                    aria-live="polite"
                    className="rounded-3xl border border-line bg-paper px-4 py-2 font-bold text-ink shadow"
                  >
                    {nothing}
                  </p>
                )}
              </div>
              {!searched && (
                <div
                  className={`absolute left-3 ${full ? 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))]' : 'bottom-3'}`}
                >
                  {regions}
                </div>
              )}
            </Suspense>
          </div>
        )}
        <div
          ref={panel}
          className={
            listFull
              ? 'fixed inset-0 z-50 overflow-y-auto bg-paper pb-[env(safe-area-inset-bottom)]'
              : `flex min-h-0 flex-col border-line lg:border-t-0 ${listHere ? 'sm:border-t' : 'border-t'} ${failed ? 'lg:col-span-2' : `${listOnPhone || listHere ? '' : 'max-sm:hidden'} lg:border-l`}`
          }
        >
          {!failed && (listFull || (listHere && !full)) && (
            <div
              className={
                listFull
                  ? 'sticky top-0 z-10 border-line border-b bg-paper pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3'
                  : 'border-line border-b p-3 sm:hidden'
              }
            >
              <div className={`grid gap-2 ${listFull ? `${IN_FULL} px-3` : ''}`}>
                {listFull && (
                  <div className="flex items-center gap-2">
                    <div className="grow">{mapSearch}</div>
                    <button
                      type="button"
                      aria-label="Close full screen"
                      onClick={() => {
                        setFull(false);
                      }}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-paper text-ink shadow hover:bg-tint"
                    >
                      <Minimize2 aria-hidden="true" className="h-5 w-5" />
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {filterButton}
                  {viewSwitch}
                </div>
                {!searched && regions}
              </div>
            </div>
          )}
          <div className={listFull ? IN_FULL : 'contents'}>
            <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-3 border-line border-b px-4 py-2">
              <h2 aria-live="polite" className="font-bold text-[1.125rem]">
                {heading}
                {under.length > 0 && (
                  <span className="block font-normal text-[0.9375rem] text-ink2">
                    {under.map((words, n) => (
                      <Fragment key={words}>
                        {n > 0 && ', '}
                        <span>{words}</span>
                      </Fragment>
                    ))}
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
                  {words.trim() || filtering > 0 || kind !== always
                    ? 'Back to your search'
                    : 'Back to all places'}
                </button>
              )}
            </div>
            {failed && (
              <div className="grid gap-3 px-4 pt-3">
                <p>The map did not load. Here is everything on it.</p>
                <div className="flex gap-2">{filterButton}</div>
              </div>
            )}
            {listed.length === 0 ? (
              <p className="px-4 py-5">
                {found.length === 0
                  ? nothing
                  : 'Nothing in this part of the map. Zoom out or move it to see more.'}
              </p>
            ) : (
              // Scrolls by keyboard through the links inside it.
              <div className="min-h-0 lg:overflow-y-auto">
                <ul>
                  {grouped.slice(0, atOnce).map(([organization, here]) => (
                    <Row
                      key={organization.id}
                      organization={organization}
                      here={here}
                      kind={kind}
                      onSport={always ? null : pickSport}
                      plain={activity !== undefined}
                      onAll={
                        only
                          ? null
                          : () => {
                              setOnly(organization);
                              toTop();
                            }
                      }
                    />
                  ))}
                </ul>
                {grouped.length > atOnce && (
                  <div className="border-line border-t p-3">
                    <button
                      type="button"
                      onClick={() => {
                        setShown(atOnce + MORE);
                      }}
                      className="min-h-12 w-full rounded-full border-2 border-emphasis px-4 font-bold text-emphasis hover:bg-tint"
                    >
                      Show {Math.min(MORE, grouped.length - atOnce)} more
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <div id="after-map" tabIndex={-1} className="outline-none" />
      {!failed && (
        <div className={listHere ? 'max-sm:hidden' : ''}>
          <MapCredit />
        </div>
      )}
      {choices}
      {choosing && (
        <FilterSheet
          known={known}
          fixed={always !== null}
          kind={kind}
          activity={activity}
          words={asking}
          filters={filters}
          onKind={(sport) => {
            chosen.current = true;
            setOnly(null);
            setKind(sport);
          }}
          onFilters={(next) => {
            chosen.current = true;
            setOnly(null);
            setFilters(next);
          }}
          onClose={() => {
            setChoosing(false);
          }}
        />
      )}
      {summary && <div className="mt-3">{summary}</div>}
      {found.length > 0 && guidesFound}
      {!failed && (
        <div
          className={`mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 ${listHere ? 'max-sm:hidden' : ''}`}
        >
          {(makersToo || grantsToo) && kind !== 'grants' && (
            <p className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-navy text-white">
                <OneIcon className="h-[1.125rem] max-w-5" />
              </span>
              {one ? 'A place to go' : 'Sports org'}
            </p>
          )}
          {grantsToo && (
            <>
              <p className="flex items-center gap-2">
                <span
                  className="grid h-7 w-7 place-items-center rounded-full text-white"
                  style={{ background: GREEN }}
                >
                  <HandCoins aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" />
                </span>
                Gives grants
              </p>
              {kind === 'grants' && (
                <PageLink page="grants=" className={`${LINK} flex min-h-11 items-center`}>
                  See their grants, and when to apply
                </PageLink>
              )}
            </>
          )}
          {makersToo && (
            <p className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-gold text-navy">
                <Wrench aria-hidden="true" className="h-4 w-4" />
              </span>
              Makes {HANDCYCLING_ONLY ? 'handcycles' : 'equipment'}
            </p>
          )}
          {!always && isSport(kind) && (
            <PageLink page={`sport=${kind}`} className={`${LINK} flex min-h-11 items-center`}>
              {sportName(kind)} guide
            </PageLink>
          )}
        </div>
      )}
      {elsewhere > 0 && everything && !failed && (
        <p className="mt-2 text-[0.9375rem] text-ink2">
          {elsewhere === 1 ? '1 more has' : `${elsewhere} more have`} no address yet.{' '}
          <span className={listOnPhone || listHere ? '' : 'max-sm:hidden'}>
            {elsewhere === 1 ? 'It is' : 'They are'} in the list, not on the map or in the count.
          </span>
        </p>
      )}
    </section>
  );
}
