import { Fragment } from 'react';
import { FilterChip, FilterGroup, FilterSheetShell } from '@/components/filter-sheet-shell';
import { TypeBadge } from '@/components/type-badge';
import type { NearHomeStatus } from '@/lib/near-home';
import {
  ALL_TYPES,
  isShown,
  ORGANIZATION_CATEGORIES,
  tapTypeChip,
  typeChipOn,
} from '@/lib/organization-categories';
import { ORGANIZATION_SPORTS } from '@/lib/organization-sports';
import { DistanceFilter } from '@/routes/events/distance-filter';
import {
  type DirectoryChip,
  type DirectoryFilters,
  directoryFilterCount,
  NO_FILTERS,
  useDirectory,
} from '@/routes/events/organization-list';
import { SportIcon } from '@/routes/events/organization-sport-icons';
import type { ClubEvent, Organization } from '@/types/domain';

const CHIPS: [DirectoryChip, string][] = [
  ['hasGrants', 'Has grants'],
  ['grantsOpen', 'Grants open now'],
  ['onCalendar', 'On the calendar'],
  ['following', 'Member of'],
];

const only = (type: string): ReadonlySet<string> =>
  new Set(ALL_TYPES.filter((one) => one !== type));

const byCount = <T extends { count: number }>(all: readonly T[]): T[] =>
  all.filter(({ count }) => count > 0).sort((a, b) => b.count - a.count);

/** A part of a sport is asked for in place of all of it; with the last one off, all of it again. */
export function tapPart(
  sports: readonly string[],
  sport: { id: string; parts: readonly { id: string }[] },
  part: string,
): string[] {
  const next = sports.includes(part)
    ? sports.filter((id) => id !== part)
    : [...sports.filter((id) => id !== sport.id), part];
  return sport.parts.some(({ id }) => next.includes(id)) ? next : [...next, sport.id];
}

/**
 * The directory's chips as a sheet, behind the header's filter button in the
 * list and on the map. The search is in the header beside it.
 */
export function OrganizationFilterSheet({
  organizations,
  events,
  following,
  filters,
  home,
  startingMiles,
  distance = true,
  onChange,
  onClose,
}: {
  organizations: Organization[];
  events: ClubEvent[];
  following: ReadonlySet<string>;
  filters: DirectoryFilters;
  /** The member's own city, and whether distances can be measured. */
  home: { city: string | null; status: NearHomeStatus };
  startingMiles: number | null;
  /** The list's; the map shows every place (the owner, 2026-11-03). */
  distance?: boolean;
  onChange: (next: DirectoryFilters) => void;
  onClose: () => void;
}) {
  const { shown } = useDirectory(organizations, events, following, filters);
  const count = shown.length;
  // Off the map's count too, where it does nothing.
  const counted = distance ? filters : { ...filters, withinMiles: startingMiles };
  const countOf = (counts: (organization: Organization) => boolean) =>
    organizations.filter(counts).length;
  // What most of them run first; what nobody here runs is not offered.
  const sports = ORGANIZATION_SPORTS.map(({ id, label, parts = [] }) => ({
    id,
    label,
    count: countOf((one) => one.sports?.includes(id) === true),
    parts: byCount(
      parts.map((part) => ({
        ...part,
        count: countOf((one) => one.sports?.includes(part.id) === true),
      })),
    ),
  }));
  const picked = (sport: { id: string; parts: readonly { id: string }[] }) =>
    [sport, ...sport.parts].some(({ id }) => filters.sports.includes(id));
  return (
    <FilterSheetShell
      title="Filter organizations"
      summary={`${count} organization${count === 1 ? '' : 's'} match right now`}
      onClose={onClose}
      onClear={() => {
        onChange({ ...NO_FILTERS, query: filters.query, withinMiles: startingMiles });
      }}
      clearCount={directoryFilterCount({ ...counted, query: '' }, startingMiles)}
      applyLabel={`Show ${count}`}
    >
      {distance ? (
        <DistanceFilter
          miles={filters.withinMiles}
          city={home.city}
          status={home.status}
          things="organizations"
          note="From the middle of your city. Those with no place of their own always show."
          onChange={(withinMiles) => {
            onChange({ ...filters, withinMiles });
          }}
        />
      ) : null}
      <FilterGroup title="Type">
        {ORGANIZATION_CATEGORIES.map((type) => (
          <Fragment key={type.id}>
            <FilterChip
              opens={type.id === 'sports'}
              label={type.label}
              count={countOf((one) => isShown(one, only(type.id)))}
              leading={<TypeBadge type={type} />}
              on={typeChipOn(filters.hiddenTypes, type.id)}
              onClick={() => {
                const hiddenTypes = tapTypeChip(filters.hiddenTypes, type.id);
                onChange({
                  ...filters,
                  hiddenTypes,
                  // Its sports go with it.
                  sports: typeChipOn(hiddenTypes, 'sports') ? filters.sports : [],
                });
              }}
            />
            {type.id === 'sports' && typeChipOn(filters.hiddenTypes, 'sports') ? (
              <fieldset className="my-1 flex w-full flex-wrap gap-1.5 border-line border-l-[3px] py-1 pl-3">
                <legend className="sr-only">Which sports</legend>
                {byCount(sports).map((sport) => (
                  <Fragment key={sport.id}>
                    <FilterChip
                      label={sport.label}
                      count={sport.count}
                      leading={
                        <SportIcon sport={sport.id} className="h-[17px] w-[17px] flex-none" />
                      }
                      opens={sport.parts.length > 0}
                      on={picked(sport)}
                      onClick={() => {
                        const without = filters.sports.filter(
                          (id) => id !== sport.id && !sport.parts.some((part) => part.id === id),
                        );
                        onChange({
                          ...filters,
                          sports: picked(sport) ? without : [...without, sport.id],
                        });
                      }}
                    />
                    {picked(sport) && sport.parts.length > 1 ? (
                      <fieldset className="flex w-full flex-wrap gap-1.5 border-line border-l-[3px] py-1 pl-3">
                        <legend className="sr-only">{sport.label}</legend>
                        {sport.parts.map((part) => (
                          <FilterChip
                            key={part.id}
                            label={part.label}
                            count={part.count}
                            on={filters.sports.includes(part.id)}
                            onClick={() => {
                              onChange({
                                ...filters,
                                sports: tapPart(filters.sports, sport, part.id),
                              });
                            }}
                          />
                        ))}
                      </fieldset>
                    ) : null}
                  </Fragment>
                ))}
              </fieldset>
            ) : null}
          </Fragment>
        ))}
      </FilterGroup>
      <FilterGroup title="Show only">
        {CHIPS.map(([key, label]) => (
          <FilterChip
            key={key}
            label={label}
            on={filters[key]}
            onClick={() => {
              onChange({ ...filters, [key]: !filters[key] });
            }}
          />
        ))}
      </FilterGroup>
    </FilterSheetShell>
  );
}
