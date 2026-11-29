import { useEffect, useMemo, useRef, useState } from 'react';
import { FilterChip, FilterGroup, FilterSheetShell } from '@/components/filter-sheet-shell';
import { OrganizationCombobox } from '@/components/organization-combobox';
import type { NearHomeStatus } from '@/lib/near-home';
import { useOrganizations } from '@/lib/organizations';
import { DistanceFilter } from '@/routes/events/distance-filter';
import { AGE_BANDS, LEAVE_OUT, toggleFilter } from '@/routes/peers/filters';
import { PEER_SORTS, type PeerSort } from '@/routes/peers/ranking';
import type { InjuryRegion, MemberFilters, Organization } from '@/types/domain';

/**
 * The peers filter sheet.
 *
 * Every option is drawn from the members actually in the club rather than from
 * a fixed list, so a filter can never offer something that matches nobody — an
 * empty result from a chip you were invited to tap reads as the app being
 * broken.
 *
 * Shares its frame with the events sheet (src/components/filter-sheet-shell.tsx),
 * which is where the width and pointer-travel reasoning lives.
 *
 * Deliberately not in columns, where the events sheet is. That sheet has eight
 * short groups and columns halve its height; this one has three groups of three,
 * twenty and twenty-four chips (more, once "Show all" is pressed). A CSS column cannot split a group without
 * breaking it across the gutter, so the long ones stay whole and the short one
 * leaves a column-height hole beside them. Stacked full width, the chips wrap
 * three or four to a row and there is no hole at all.
 */

/**
 * How many topics are drawn before "Show all". They come most common first, so
 * these are the ones that narrow a deck; the rest are mostly one member's own
 * words. Until 2026-10-01 the list stopped here, and a topic past it could be
 * found by the deck's search but never ticked.
 */
export const TOPICS_SHOWN = 24;

export interface FilterSheetProps {
  regions: InjuryRegion[];
  /** Somebody in the deck has a spinal cord condition: offer its chip. */
  conditions: boolean;
  /** The organizations of the members in the list, by name (organizationsIn). */
  organizations: string[];
  /** The member's own city and whether distances can be measured. */
  home: { city: string | null; status: NearHomeStatus };
  /** The list's; the map shows everybody on it (the owner, 2026-11-03). */
  distance?: boolean;
  /** Age groups somebody in the deck is in (ageBandsIn). */
  ages: string[];
  /** Every topic, most common first. The sheet decides how many to draw. */
  topics: string[];
  filters: MemberFilters;
  /**
   * The list's order (the owner, 2026-11-16: in Filter, not beside the count).
   * Left out on the map, which has no order.
   */
  sorting?: { sort: PeerSort; byDistance: boolean; onSort: (sort: PeerSort) => void } | undefined;
  /** How many members the current selection matches, computed by the caller. */
  matchCount: number;
  activeCount: number;
  onChange: (next: MemberFilters) => void;
  onClear: () => void;
  onClose: () => void;
}

export function FilterSheet({
  regions,
  conditions,
  organizations,
  home,
  distance = true,
  ages,
  topics,
  filters,
  sorting,
  matchCount,
  activeCount,
  onChange,
  onClear,
  onClose,
}: FilterSheetProps) {
  const [allTopics, setAllTopics] = useState(false);
  // The filter goes by name: each name's entry in the directory, for its town
  // in the list and in the search, under the name as its value.
  const { organizations: directory } = useOrganizations();
  const memberOf = useMemo(() => {
    const names = [
      ...new Set([...(filters.organization ? [filters.organization] : []), ...organizations]),
    ].sort((a, b) => a.localeCompare(b));
    const byName = new Map(directory.map((o) => [o.name, o]));
    // One the directory has not read yet is listed by its name alone.
    return names.map(
      (name): Organization => ({
        ...(byName.get(name) ?? {
          shortCode: '',
          city: '',
          description: '',
          tags: [],
          canInvite: false,
          logoPath: null,
        }),
        id: name,
        name,
      }),
    );
  }, [directory, organizations, filters.organization]);
  const topicGroup = useRef<HTMLDivElement | null>(null);
  // A ticked topic is always drawn, wherever it falls in the order.
  const shownTopics = allTopics
    ? topics
    : topics.filter((topic, index) => index < TOPICS_SHOWN || filters.topics.includes(topic));
  const hiddenCount = topics.length - shownTopics.length;

  // The button that revealed them is gone, so focus goes to the first topic
  // that was not there before, rather than to the top of the page.
  useEffect(() => {
    if (!allTopics) return;
    const chips = topicGroup.current?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
    const firstNew = chips ? chips[TOPICS_SHOWN] : undefined;
    firstNew?.focus();
  }, [allTopics]);

  return (
    <FilterSheetShell
      title={sorting ? 'Filter and sort peers' : 'Filter peers'}
      summary={`${matchCount} member${matchCount === 1 ? '' : 's'} match right now`}
      onClose={onClose}
      onClear={onClear}
      clearCount={activeCount}
      applyLabel={`Show ${matchCount}`}
    >
      {/* A dropdown, as Member of (the owner, 2026-11-16). */}
      {sorting ? (
        <label className="mb-4 block">
          <span className="mb-2 block font-extrabold font-head text-[0.71875rem] text-grey uppercase tracking-[0.13em]">
            Sort by
          </span>
          <select
            value={sorting.sort}
            onChange={(event) => {
              sorting.onSort(event.target.value as PeerSort);
            }}
            className="min-h-[44px] w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 text-[1rem] text-ink outline-none focus:border-emphasis"
          >
            {PEER_SORTS.filter(([value]) => value !== 'nearest' || sorting.byDistance).map(
              ([value, words]) => (
                <option key={value} value={value}>
                  {words}
                </option>
              ),
            )}
          </select>
        </label>
      ) : null}

      {distance ? (
        <DistanceFilter
          miles={filters.withinMiles}
          city={home.city}
          status={home.status}
          things="members"
          note="From the middle of your city to the middle of theirs. Members who keep off the map aren’t counted."
          onChange={(withinMiles) => {
            onChange({ ...filters, withinMiles });
          }}
        />
      ) : null}

      {/* Mentors and who is included, in one group, ticked is shown (the owner,
          2026-11-12): professionals and family start unticked, so the deck is
          members with SCI/D. */}
      <FilterGroup title="Include">
        {LEAVE_OUT.map(({ id, label }) => (
          <FilterChip
            key={id}
            label={label}
            on={!filters.leaveOut.includes(id)}
            onClick={() => {
              onChange(toggleFilter(filters, 'leaveOut', id));
            }}
          />
        ))}
      </FilterGroup>

      {regions.length > 0 || conditions ? (
        <FilterGroup title="Level or condition">
          {regions
            .filter((region) => region !== 'Unknown')
            .map((region) => (
              <FilterChip
                key={region}
                label={region}
                on={filters.regions.includes(region)}
                onClick={() => {
                  onChange(toggleFilter(filters, 'regions', region));
                }}
              />
            ))}
          {conditions ? (
            <FilterChip
              label="Spinal cord or nerve disorder"
              on={filters.condition}
              onClick={() => {
                onChange({ ...filters, condition: !filters.condition });
              }}
            />
          ) : null}
          {/* Last, after the disorders (the owner, 2026-11-12). */}
          {regions.includes('Unknown') ? (
            <FilterChip
              label="Unknown"
              on={filters.regions.includes('Unknown')}
              onClick={() => {
                onChange(toggleFilter(filters, 'regions', 'Unknown'));
              }}
            />
          ) : null}
        </FilterGroup>
      ) : null}

      {ages.length > 0 ? (
        <FilterGroup title="Age">
          {AGE_BANDS.filter((band) => ages.includes(band.id)).map((band) => (
            <FilterChip
              key={band.id}
              label={band.label}
              on={filters.ages.includes(band.id)}
              onClick={() => {
                onChange(toggleFilter(filters, 'ages', band.id));
              }}
            />
          ))}
        </FilterGroup>
      ) : null}

      {organizations.length > 0 || filters.organization ? (
        // Search and the whole list in one (the owner, 2026-11-28).
        <div className="mb-4">
          <OrganizationCombobox
            id="peer-filter-organization"
            label="Member of"
            labelClassName="mb-2 block font-extrabold font-head text-[0.71875rem] text-grey uppercase tracking-[0.13em]"
            yours={[]}
            others={memberOf}
            value={filters.organization ?? ''}
            onChange={(name) => {
              onChange({ ...filters, organization: name || null });
            }}
            none="Any organization"
            className="min-h-[44px] w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 text-[1rem] text-ink outline-none focus:border-emphasis"
          />
        </div>
      ) : null}

      {topics.length > 0 ? (
        <div ref={topicGroup}>
          <FilterGroup title="Happy to talk about">
            {shownTopics.map((topic) => (
              <FilterChip
                key={topic}
                label={topic}
                on={filters.topics.includes(topic)}
                onClick={() => {
                  onChange(toggleFilter(filters, 'topics', topic));
                }}
              />
            ))}
          </FilterGroup>
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={() => {
                setAllTopics(true);
              }}
              data-target="small"
              className="-mt-2 mb-4 font-semibold text-[0.8125rem] text-emphasis underline decoration-line underline-offset-2 hover:decoration-emphasis"
            >
              Show all {topics.length} topics
            </button>
          ) : null}
        </div>
      ) : null}
    </FilterSheetShell>
  );
}
