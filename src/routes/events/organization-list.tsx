import { Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FilterChip } from '@/components/filter-sheet-shell';
import { californiaToday, type Grant, grantStatus, useGrantsByOrganization } from '@/lib/grants';
import { NO_CATEGORY } from '@/lib/organization-categories';
import { useWithDescriptions } from '@/lib/organization-descriptions';
import { runsSport } from '@/lib/organization-sports';
import { matchesSearch, searchWords } from '@/lib/search';
import { FollowButton } from '@/routes/events/follow-button';
import { OrganizationBadge } from '@/routes/events/organization-badge';
import { organizationTown, placesOf } from '@/routes/events/organization-places';
import type { ClubEvent, Organization } from '@/types/domain';

/**
 * The organizations directory, from `orgList()` in the mock, under Events because an organization
 * matters here mostly as the one running things.
 *
 * One list, no sections: splitting by "can let you in" was tried and reverted, since every reader
 * is already a member; the chip carries it. Busiest first, not alphabetical, when there is no home
 * to measure from: alphabetical put an empty calendar above the body running most of the events.
 */

export interface DirectoryFilters {
  query: string;
  hasGrants: boolean;
  grantsOpen: boolean;
  onCalendar: boolean;
  following: boolean;
  /** Types not shown, as Layers' checkboxes and the sheet's Type chips both set. */
  hiddenTypes: ReadonlySet<string>;
  /** Any one of these will do. */
  sports: readonly string[];
  /** How far; the screen applies it. One with no place is never left out. */
  withinMiles: number | null;
}

/** The filters that are one chip each. */
export type DirectoryChip = 'hasGrants' | 'grantsOpen' | 'onCalendar' | 'following';

export const NO_FILTERS: DirectoryFilters = {
  query: '',
  hasGrants: false,
  grantsOpen: false,
  onCalendar: false,
  following: false,
  hiddenTypes: new Set(),
  sports: [],
  withinMiles: null,
};

/** Whether any of an organization's grants is open on `today`. */
export function hasOpenGrant(grants: Grant[] | undefined, today: string): boolean {
  return (grants ?? []).some((g) => grantStatus(g, today).kind === 'open');
}

/**
 * The directory's search and chips (the owner, 2026-10-20). The search matches
 * the name, place, description and tags, every word somewhere; each chip
 * narrows the list when nothing is typed.
 */
export function matchesDirectory(
  organization: Organization,
  filters: DirectoryFilters,
  facts: { grants: Grant[] | undefined; eventCount: number; following: boolean; today: string },
): boolean {
  const words = searchWords(filters.query);
  if (words.length > 0) {
    // A search looks through the whole directory, whatever the chips say
    // (the owner, 2026-11-01).
    return matchesSearch(
      [organization.name, organization.city, organization.description, ...organization.tags],
      words,
    );
  }
  if (filters.hasGrants && (facts.grants ?? []).length === 0) return false;
  if (filters.grantsOpen && !hasOpenGrant(facts.grants, facts.today)) return false;
  if (filters.onCalendar && facts.eventCount === 0) return false;
  if (filters.following && !facts.following) return false;
  if (filters.hiddenTypes.has(organization.category ?? NO_CATEGORY)) return false;
  if (filters.sports.length > 0 && !filters.sports.some((s) => runsSport(organization, s))) {
    return false;
  }
  return true;
}

/** Busiest first, then alphabetical among the equally quiet. */
export function byCalendarActivity(
  counts: Map<string, number>,
): (a: Organization, b: Organization) => number {
  return (a, b) =>
    (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name);
}

/**
 * Nearest first (the owner, 2026-11-05), to the mile, then busiest, then by
 * name. One with no place on the map follows, busiest first. With no home to
 * measure from, `byCalendarActivity`.
 */
export function byNearestThenActivity(
  miles: ReadonlyMap<string, number>,
  counts: Map<string, number>,
): (a: Organization, b: Organization) => number {
  const busiest = byCalendarActivity(counts);
  return (a, b) => {
    const ma = miles.get(a.id);
    const mb = miles.get(b.id);
    if (ma === undefined || mb === undefined) {
      if (ma !== mb) return ma === undefined ? 1 : -1;
      return busiest(a, b);
    }
    return Math.round(ma) - Math.round(mb) || busiest(a, b);
  };
}

/**
 * The card is a div and the badge, name and line under it are the button: Follow cannot sit
 * inside a `<button>` (invalid HTML; browsers drop the inner one).
 */
export function OrganizationRow({
  organization,
  eventCount,
  grants,
  grantOpen,
  following,
  requested = false,
  onToggleFollow,
  onOpen,
  locations = placesOf(organization).length,
}: {
  organization: Organization;
  eventCount: number;
  grants: number;
  grantOpen: boolean;
  following: boolean;
  requested?: boolean;
  onToggleFollow: ((id: string) => void) | undefined;
  onOpen: (id: string) => void;
  /** Its places, when more than one is worth saying. */
  locations?: number;
}) {
  return (
    <div className="mb-[11px] w-full rounded-[17px] border border-line bg-paper p-3.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            onOpen(organization.id);
          }}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <OrganizationBadge
            organization={organization}
            size="lg"
            className="h-[52px] w-[52px] rounded-[16px] text-[0.875rem]"
          />
          <span className="min-w-0 flex-1">
            <span className="block font-extrabold font-head text-[1.03125rem] text-ink leading-[1.2] tracking-[-0.01em]">
              {organization.name}
            </span>
            {organization.summary ? (
              <span className="mt-[3px] block text-[0.8125rem] text-ink leading-[1.35]">
                {organization.summary}
              </span>
            ) : null}
            <span className="mt-[3px] block text-[0.8125rem] text-ink2 leading-[1.42]">
              {[
                organizationTown(organization),
                locations > 1 ? `${locations} locations` : null,
                eventCount > 0 ? `${eventCount} on the calendar` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        </button>
        {onToggleFollow && (
          <FollowButton
            following={following}
            requested={requested}
            onToggle={() => {
              onToggleFollow(organization.id);
            }}
            className="flex-none"
          />
        )}
      </div>
      {organization.canInvite || grants > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {organization.canInvite ? (
            <span className="rounded-full bg-gold-lt px-2.5 py-[5px] font-semibold text-[0.7375rem] text-gold-dp leading-[1.25]">
              Can issue invites
            </span>
          ) : null}
          {grantOpen ? (
            <span className="rounded-full bg-gold-lt px-2.5 py-[5px] font-semibold text-[0.7375rem] text-gold-ink leading-[1.25]">
              Grant applications open
            </span>
          ) : grants > 0 ? (
            <span className="rounded-full border border-line px-2.5 py-[4px] font-semibold text-[0.7375rem] text-ink2 leading-[1.25]">
              {grants === 1 ? 'Gives a grant' : `Gives ${grants} grants`}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** How many of the directory's filters are on, for a chip's count. */
export function directoryFilterCount(
  filters: DirectoryFilters,
  startingMiles: number | null = null,
): number {
  return (
    (filters.withinMiles === startingMiles ? 0 : 1) +
    (filters.query.trim() ? 1 : 0) +
    (filters.hiddenTypes.size > 0 ? 1 : 0) +
    filters.sports.length +
    [filters.hasGrants, filters.grantsOpen, filters.onCalendar, filters.following].filter(Boolean)
      .length
  );
}

/** Counts each organization's events, for "N on the calendar" and the order. */
export function eventCounts(events: ClubEvent[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const event of events) {
    // Its co-hosts count it too (20261105170000).
    for (const id of [event.organizationId, ...event.cohostIds]) {
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** The directory as its filters leave it, busiest first: the list and the map read the same. */
export function useDirectory(
  organizations: Organization[],
  events: ClubEvent[],
  following: ReadonlySet<string>,
  filters: DirectoryFilters,
  /** Miles to each placed organization; empty with no home to measure from. */
  milesAway: ReadonlyMap<string, number> = new Map(),
) {
  // One read of every grant, shared by the list, its sheet and the map.
  const grants = useGrantsByOrganization();
  const today = californiaToday();
  const counts = useMemo(() => eventCounts(events), [events]);
  // The search and the sport filters read the descriptions too.
  const described = useWithDescriptions(organizations);
  const shown = useMemo(
    () =>
      [...described]
        .filter((organization) =>
          matchesDirectory(organization, filters, {
            grants: grants.get(organization.id),
            eventCount: counts.get(organization.id) ?? 0,
            following: following.has(organization.id),
            today,
          }),
        )
        .sort(
          milesAway.size > 0
            ? byNearestThenActivity(milesAway, counts)
            : byCalendarActivity(counts),
        ),
    [described, filters, grants, counts, following, today, milesAway],
  );
  return { shown, grants, counts, today };
}

export function OrganizationList({
  organizations,
  events,
  following,
  requested,
  onToggleFollow,
  onOpen,
  filters: given,
  onFiltersChange,
  milesAway,
}: {
  organizations: Organization[];
  /** Used only to count what each organization is running. */
  events: ClubEvent[];
  following: Set<string>;
  requested?: ReadonlySet<string>;
  onToggleFollow: ((id: string) => void) | undefined;
  onOpen: (id: string) => void;
  /** Held by the screen, so its map shows what the list does; else its own. */
  filters?: DirectoryFilters;
  onFiltersChange?: (next: DirectoryFilters) => void;
  /** Miles to each placed organization, for nearest first. */
  milesAway?: ReadonlyMap<string, number>;
}) {
  const [own, setOwn] = useState<DirectoryFilters>(NO_FILTERS);
  const filters = given ?? own;
  const setFilters = (change: (current: DirectoryFilters) => DirectoryFilters) => {
    const next = change(filters);
    if (onFiltersChange) onFiltersChange(next);
    else setOwn(next);
  };
  const { shown, grants, counts, today } = useDirectory(
    organizations,
    events,
    following,
    filters,
    milesAway,
  );
  const filtered = directoryFilterCount({ ...filters, withinMiles: null }) > 0;
  const toggle = (key: DirectoryChip) => {
    setFilters((f) => ({ ...f, [key]: !f[key] }));
  };

  return (
    <>
      {/* A screen holding the filters puts them in its own header. */}
      {given ? null : (
        <>
          <div className="relative mb-2.5">
            <Search
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 h-[16px] w-[16px] text-grey"
              strokeWidth={2}
              aria-hidden="true"
            />
            <input
              type="search"
              value={filters.query}
              onChange={(e) => {
                setFilters((f) => ({ ...f, query: e.target.value }));
              }}
              aria-label="Search organizations"
              placeholder="Search by name, place or what they do"
              className="min-h-[44px] w-full rounded-full border-[1.6px] border-line bg-canvas py-2 pr-9 pl-9 text-[0.875rem] text-ink outline-none transition-colors placeholder:text-grey focus:border-emphasis [&::-webkit-search-cancel-button]:appearance-none"
            />
            {filters.query ? (
              <button
                type="button"
                onClick={() => {
                  setFilters((f) => ({ ...f, query: '' }));
                }}
                aria-label="Clear the search"
                data-target="small"
                className="-translate-y-1/2 absolute top-1/2 right-2 grid h-[26px] w-[26px] place-items-center rounded-full text-grey transition-colors hover:bg-tint hover:text-ink"
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            ) : null}
          </div>
          <fieldset className="mb-3 flex flex-wrap gap-1.5">
            <legend className="sr-only">Filter organizations</legend>
            <FilterChip
              label="Has grants"
              on={filters.hasGrants}
              onClick={() => {
                toggle('hasGrants');
              }}
            />
            <FilterChip
              label="Grants open now"
              on={filters.grantsOpen}
              onClick={() => {
                toggle('grantsOpen');
              }}
            />
            <FilterChip
              label="On the calendar"
              on={filters.onCalendar}
              onClick={() => {
                toggle('onCalendar');
              }}
            />
            <FilterChip
              label="Member of"
              on={filters.following}
              onClick={() => {
                toggle('following');
              }}
            />
          </fieldset>
        </>
      )}
      {filtered ? (
        <p role="status" className="mb-2.5 text-[0.8125rem] text-ink2">
          {shown.length === 0
            ? 'No organizations match.'
            : `${shown.length} ${shown.length === 1 ? 'organization matches' : 'organizations match'}.`}{' '}
          <button
            type="button"
            onClick={() => {
              setFilters(() => NO_FILTERS);
            }}
            className="min-h-[36px] font-semibold text-emphasis underline underline-offset-2"
            data-target="small"
          >
            Show all
          </button>
        </p>
      ) : null}
      {shown.map((organization) => (
        <OrganizationRow
          key={organization.id}
          organization={organization}
          eventCount={counts.get(organization.id) ?? 0}
          grants={grants.get(organization.id)?.length ?? 0}
          grantOpen={hasOpenGrant(grants.get(organization.id), today)}
          following={following.has(organization.id)}
          requested={requested?.has(organization.id) === true}
          onToggleFollow={onToggleFollow}
          onOpen={onOpen}
        />
      ))}
      <p className="mt-4 rounded-r-[11px] border-gold border-l-[3px] bg-gold-lt px-3.5 py-3 text-gold-ink text-[0.7875rem] leading-[1.5]">
        Organizations are one of the two ways a new member gets in. The other is a mentor.
      </p>
    </>
  );
}
