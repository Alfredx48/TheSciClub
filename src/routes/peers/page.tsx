import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CardsShown } from '@/components/cards-shown';
import { FilterButton } from '@/components/filter-button';
import { HeaderSearch } from '@/components/header-search';
import { LoadingCards } from '@/components/loading-cards';
import { MoreRows } from '@/components/more-rows';
import { TwoWayToggle } from '@/components/two-way-toggle';
import { useFilterPlace } from '@/lib/filter-place';
import { useHome } from '@/lib/home-state';
import { useMapData } from '@/lib/map-data';
import { useBrowseMembers } from '@/lib/members';
import type { NearHomeStatus } from '@/lib/near-home';
import { useSession } from '@/lib/session';
import { type MapProblem, MapProblemNote, MapView } from '@/routes/map/map-view';
import { useListOrMap, ViewSwitch } from '@/routes/map/view-switch';
import { FilterSheet } from '@/routes/peers/filter-sheet';
import {
  activeFilterCount,
  ageBandsIn,
  filterMembers,
  hasConditions,
  memberMiles,
  memberPlaces,
  membersBeyond,
  milesForEnough,
  organizationsIn,
  othersOnly,
  regionsIn,
  startingFilters,
  topicsIn,
} from '@/routes/peers/filters';
import { MemberCard } from '@/routes/peers/member-card';
import {
  PEER_SORTS,
  type PeerSort,
  rankMembers,
  sortMembers,
  sortNote,
} from '@/routes/peers/ranking';
import {
  inEdgeGuard,
  nextSegment,
  startsInHorizontalScroller,
  swipeDirection,
} from '@/routes/peers/swipe';
import {
  DEFAULT_MEMBER_FILTERS,
  EMPTY_MEMBER_FILTERS,
  type MemberFilters,
  type PeersSegment,
} from '@/types/domain';

/** The first cards' photographs load at once; the rest before they are scrolled to. */
const FIRST_PHOTOS = 6;

/**
 * Peers — the deck of members, and the first thing somebody sees after joining.
 *
 * Everyone / Mentors are segment pills rather than separate tabs,
 * because at this card size a segment is a change of content and nothing else.
 * Horizontal swipe does the same thing as the pills; it is an accelerator and
 * never the only way through, because switch control, keyboard and VoiceOver
 * users cannot reliably swipe.
 */

const SEGMENTS = [
  ['everyone', 'Peers'],
  ['mentors', 'Mentors'],
] as const;

// Keep the entire directory searchable, but mount photos and cards only
// as the reader approaches them. The button works without an observer.
const PAGE = 24;
export default function PeersPage() {
  const navigate = useNavigate();
  const { members, loading, error, signedOut } = useBrowseMembers('deck', { probeOnReturn: true });
  const session = useSession();
  const memberId = session.status === 'signed-in' ? session.userId : null;
  const [segment, setSegment] = useState<PeersSegment>('everyone');
  const [filters, setFilters] = useState<MemberFilters>(DEFAULT_MEMBER_FILTERS);
  const [sort, setSort] = useState<PeerSort>('name');
  const [sheetOpen, setSheetOpen] = useState(false);
  // The map, once opened, stays mounted and is hidden for the list.
  const [view, setView] = useListOrMap('/peers');
  const [mapOpened, setMapOpened] = useState(view === 'map');
  if (view === 'map' && !mapOpened) setMapOpened(true);
  const [mapProblem, setMapProblem] = useState<MapProblem | null>(null);
  const showingMap = view === 'map' && !mapProblem;

  const deckRef = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  useLayoutEffect(() => {
    const deck = deckRef.current;
    if (!deck || loading || error || signedOut) return;
    deck.scrollTop = savedScroll.current;
    const remember = () => {
      savedScroll.current = deck.scrollTop;
    };
    deck.addEventListener('scroll', remember);
    return () => {
      deck.removeEventListener('scroll', remember);
    };
  }, [loading, error, signedOut]);
  const dragStart = useRef<{ x: number; y: number; target: Element | null } | null>(null);

  // No viewer yet — the signed-in member's own row arrives with onboarding.
  // rankMembers keeps the incoming order when the viewer is null.
  const viewer = null;

  // Filtered once, before both the deck and the count below it, so the two
  // cannot disagree about who is in it.
  const others = useMemo(() => othersOnly(members, memberId), [members, memberId]);

  // Staff and family & friends see their own kind from the start (the owner,
  // 2026-11-16). The reader's row is in the list; until it is, the club's
  // usual start, replaced once it lands if nothing was changed meanwhile.
  const ownKind = members.find((member) => member.id === memberId)?.injuryType;
  const starting = useMemo(() => startingFilters(ownKind), [ownKind]);
  const [startedFrom, setStartedFrom] = useState(DEFAULT_MEMBER_FILTERS);
  if (startedFrom !== starting) {
    setStartedFrom(starting);
    if (filters === startedFrom) setFilters(starting);
  }

  // The map's own data: distances, and where the map first zooms to. The
  // list starts at any distance (the owner, 2026-11-10: a friend 30 minutes
  // away was left out of a small club), so list view reads no map RPCs until
  // Map view, the filter sheet, distance filtering, or distance sorting needs them.
  const home = useHome();
  const needMapData = showingMap || sheetOpen || filters.withinMiles !== null || sort === 'nearest';
  const mapData = useMapData(needMapData, showingMap ? 'all' : 'peers');
  const mapZoomMiles = useMemo(
    () => milesForEnough(mapData.contents.home, memberPlaces(mapData.contents, memberId)),
    [mapData.contents, memberId],
  );
  // From a place the member chose instead of home (filter-place.ts).
  const place = useFilterPlace();
  const far = useMemo(
    () =>
      membersBeyond(
        place ? { ...mapData.contents, home: place } : mapData.contents,
        filters.withinMiles,
      ),
    [mapData.contents, filters.withinMiles, place],
  );
  const distanceStatus: NearHomeStatus =
    filters.withinMiles === null
      ? 'any'
      : mapData.status === 'error'
        ? 'error'
        : mapData.status === 'loading'
          ? 'loading'
          : place || mapData.contents.home
            ? 'ready'
            : 'unplaced';

  // Measured from the same place as the distance filter.
  const miles = useMemo(
    () => memberMiles(place ? { ...mapData.contents, home: place } : mapData.contents),
    [mapData.contents, place],
  );
  const canSortByDistance = miles.size > 0;
  const shownSort: PeerSort = sort === 'nearest' && !canSortByDistance ? 'name' : sort;
  const visible = useMemo(
    () =>
      sortMembers(
        rankMembers(filterMembers(others, filters, segment, far), viewer),
        shownSort,
        miles,
      ),
    [others, filters, segment, far, shownSort, miles],
  );
  // Distance is the list's (the owner, 2026-11-03): the map shows everybody.
  const onMap = useMemo(
    () => (mapOpened ? filterMembers(others, { ...filters, withinMiles: null }, segment) : []),
    [others, filters, segment, mapOpened],
  );
  // Those in the list as it stands without this choice, so it never offers nobody.
  const organizations = useMemo(
    () =>
      sheetOpen
        ? organizationsIn(filterMembers(others, { ...filters, organization: null }, segment, far))
        : [],
    [others, filters, segment, far, sheetOpen],
  );

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch || inEdgeGuard(touch.clientX)) {
      dragStart.current = null;
      return;
    }
    dragStart.current = { x: touch.clientX, y: touch.clientY, target: e.target as Element };
  }, []);

  const onTouchEnd = useCallback((e: React.TouchEvent) => {
    const start = dragStart.current;
    dragStart.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) return;

    const direction = swipeDirection(touch.clientX - start.x, touch.clientY - start.y);
    if (!direction) return;
    if (startsInHorizontalScroller(start.target, deckRef.current, direction)) return;

    setSegment((current) => nextSegment(current, direction));
  }, []);

  // A chosen order counts in the list, where it applies (it is in Filter).
  const filterCount =
    activeFilterCount(showingMap ? { ...filters, withinMiles: null } : filters, null, starting) +
    (!showingMap && shownSort !== 'name' ? 1 : 0);
  const totalInSegment = useMemo(
    () => filterMembers(others, EMPTY_MEMBER_FILTERS, segment).length,
    [others, segment],
  );
  const [windowSize, setWindowSize] = useState({ filters, segment, limit: PAGE });
  const limit =
    windowSize.filters === filters && windowSize.segment === segment ? windowSize.limit : PAGE;
  const more = useCallback(() => {
    setWindowSize({ filters, segment, limit: limit + PAGE });
  }, [filters, segment, limit]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* As Events (the owner, 2026-11-01). Peers is everybody, mentors too;
          Mentors narrows to them. The search reads across name, place, level,
          topics, interests and the bio. */}
      <header
        // The test site's click map: the top of the plain list alone, never while
        // it is narrowed, sorted or a map.
        data-trial-map={
          view === 'list' && !sheetOpen && filterCount === 0 && filters.search === ''
            ? '/peers/header'
            : undefined
        }
        className="flex-none border-line border-b bg-paper px-[18px] pt-2.5"
      >
        <h1 className="sr-only">Peers</h1>
        {/* Wraps rather than cutting List and Map off a small phone at a larger
            text size; they keep to the right (the owner, 2026-11-06). */}
        <div className="mx-auto flex w-full max-w-[1100px] flex-wrap items-center justify-between gap-2">
          <TwoWayToggle label="Show" options={SEGMENTS} value={segment} onChange={setSegment} />
          <ViewSwitch view={view} onChange={setView} className="ml-auto" intro="peers-map" />
        </div>
        <div className="mx-auto flex w-full max-w-[1100px] items-center gap-2 py-2">
          <HeaderSearch
            label="Search members by name"
            placeholder="Search by name"
            value={filters.search}
            onChange={(search) => {
              setFilters((f) => ({ ...f, search }));
            }}
          />
          <FilterButton
            count={filterCount}
            onClick={() => {
              setSheetOpen(true);
            }}
          />
        </div>
      </header>

      {mapOpened ? (
        <MapView
          hidden={!showingMap}
          onProblem={setMapProblem}
          focus="peers"
          members={onMap}
          zoomToMiles={mapZoomMiles}
          backState={{ from: 'peers-map' }}
        />
      ) : null}

      <div
        ref={deckRef}
        hidden={showingMap}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="flex-1 overflow-y-auto px-4 pt-3.5 pb-[18px] md:px-6"
      >
        {view === 'map' && mapProblem ? (
          <div className="mx-auto w-full max-w-[1100px]">
            <MapProblemNote problem={mapProblem} />
          </div>
        ) : null}
        {loading ? (
          <LoadingCards label="Loading members…" count={2} height={360} />
        ) : signedOut ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[0.875rem] text-ink2 leading-relaxed">
              The club is members only. Sign in to see who is here.
            </p>
            <p className="mt-2 text-[0.78125rem] text-grey leading-relaxed">
              Nothing inside the club is public.
            </p>
          </div>
        ) : error ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[0.875rem] text-ink2 leading-relaxed">Could not load members.</p>
            <p className="mt-2 text-[0.78125rem] text-grey leading-relaxed">{error}</p>
          </div>
        ) : (
          <>
            {/* Timed for page speed, in the deck only (the owner, 2026-11-04). */}
            {showingMap ? null : <CardsShown />}
            <div className="mx-auto w-full max-w-[1100px]">
              <p className="mb-3 text-[0.78125rem] text-grey">
                {visible.length} of {totalInSegment} member{totalInSegment === 1 ? '' : 's'}
                {/* The order chosen in Filter, said where the list is (Fable review). */}
                {shownSort === 'name'
                  ? ''
                  : ` · ${PEER_SORTS.find(([value]) => value === shownSort)?.[1].toLowerCase() ?? ''}`}
              </p>
              {/* One column on a phone, more as the shell widens. The gap
                  replaces the card's own bottom margin so rows and columns are
                  spaced the same. */}
              {/* The columns follow the shell, not the viewport. At `sm` the deck went
                  two-up while the shell was still capped at 480px, so two cards shared
                  a phone-width column and every name wrapped. */}
              {/* Above `md` the columns fill by width rather than by breakpoint:
                  as many 300px cards as fit. Fixed counts left a ~1000px window
                  with two cards nearly 500px wide each, which is a poster, not
                  a deck. */}
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
                {visible.slice(0, limit).map((member, index) => (
                  <MemberCard
                    key={member.id}
                    member={member}
                    priority={index < FIRST_PHOTOS}
                    sortNote={sortNote(member, shownSort, miles)}
                    onOpen={() => {
                      void navigate(`/peers/${member.id}`);
                    }}
                  />
                ))}
              </div>
              {visible.length > limit && (
                <MoreRows key={limit} more={more}>
                  Show more members
                </MoreRows>
              )}
            </div>
            {visible.length === 0 ? (
              <div className="px-6 py-10 text-center text-[0.875rem] text-grey leading-relaxed">
                <p>
                  Nobody matches that yet.
                  <br />
                  {filters.search ? 'Try fewer words.' : 'Try widening the filters.'}
                </p>
                <button
                  type="button"
                  className="mt-2 min-h-11 font-semibold text-emphasis underline underline-offset-2"
                  onClick={() => {
                    if (filters.search) setFilters((current) => ({ ...current, search: '' }));
                    else setSheetOpen(true);
                  }}
                >
                  {filters.search ? 'Clear search' : 'Change filters'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {sheetOpen ? (
        <FilterSheet
          regions={regionsIn(members)}
          conditions={hasConditions(members)}
          organizations={organizations}
          home={{ city: home?.city ?? null, status: distanceStatus }}
          distance={!showingMap}
          ages={ageBandsIn(members)}
          // Frequency-ordered. The sheet draws the common ones and keeps the
          // long tail of one-person topics behind "Show all", where it cannot
          // bury the ones that narrow a deck and is still reachable.
          topics={topicsIn(members)}
          filters={filters}
          sorting={
            showingMap
              ? undefined
              : { sort: shownSort, byDistance: canSortByDistance, onSort: setSort }
          }
          matchCount={showingMap ? onMap.length : visible.length}
          activeCount={filterCount}
          onChange={setFilters}
          onClear={() => {
            setFilters(starting);
            setSort('name');
          }}
          onClose={() => {
            setSheetOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
