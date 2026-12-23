import { Blend, MapPin, Tent, Video } from 'lucide-react';
import { FilterChip, FilterGroup, FilterSheetShell } from '@/components/filter-sheet-shell';
import { OrganizationCombobox } from '@/components/organization-combobox';
import { TypeBadge } from '@/components/type-badge';
import type { NearHomeStatus } from '@/lib/near-home';
import { ORGANIZATION_CATEGORIES } from '@/lib/organization-categories';
import { DistanceFilter } from '@/routes/events/distance-filter';
import {
  CAMP_TAG,
  followedHostIds,
  onlyCamps,
  selectsExactly,
  toggleCamps,
  toggleFilter,
} from '@/routes/events/filters';
import {
  DATE_WINDOW_LABELS,
  DATE_WINDOWS,
  type DateWindow,
  type EventFilters,
  type EventFormat,
  type EventTag,
  type Organization,
} from '@/types/domain';

/**
 * The events filter sheet.
 *
 * Every option is drawn from the events actually on the calendar rather than
 * from a fixed list, so a chip can never match nothing. An empty result from a
 * chip you were invited to tap reads as the app being broken, and here it is
 * worse than on Peers: an empty calendar looks like a club with nothing going
 * on.
 *
 * That is also why the tag groups come from the events rather than from the
 * taxonomy table. The taxonomy has thirty tags and a given month uses eight;
 * offering the other twenty-two is offering twenty-two ways to empty the
 * screen.
 *
 * The groups are laid out in columns on a wide screen. Most of them hold one to
 * three chips, so stacked they were a column of headings with air between them
 * and the whole sheet scrolled — see the shell for why scrolling and width are
 * the same problem here.
 */

/**
 * How an event is reached, first in the sheet and with an icon each (the
 * owner, 2026-11-03: "In-person, online, hybrid as the top three pills").
 */
const FORMAT_CHIPS: Record<EventFormat, { label: string; icon: typeof MapPin }> = {
  in_person: { label: 'In-person', icon: MapPin },
  online: { label: 'Online', icon: Video },
  hybrid: { label: 'Hybrid', icon: Blend },
};

/** More hosts than this, and Hosted by is a list to pick from (the owner, 2026-11-03). */
const MOST_HOST_CHIPS = 5;

const RSVP_CHOICES: ['going' | 'interested' | 'been-to' | null, string][] = [
  [null, 'All events'],
  ['going', "I'm going"],
  ['interested', 'Interested'],
  ['been-to', 'Been to'],
];

export interface EventFilterSheetProps {
  tags: EventTag[];
  formats: EventFormat[];
  organizations: Organization[];
  /** Organization ids the viewer follows. Used for the "Ones you follow" chip. */
  following: ReadonlySet<string>;
  /** The member's home city, and whether its distances are known. */
  home: { city: string | null; status: NearHomeStatus };
  filters: EventFilters;
  /** The member's own RSVP list, or null for every event. */
  rsvp: 'going' | 'interested' | 'been-to' | null;
  /** The list's; the map shows every place. */
  distance?: boolean;
  onRsvpChange: (next: 'going' | 'interested' | 'been-to' | null) => void;
  matchCount: number;
  activeCount: number;
  onChange: (next: EventFilters) => void;
  onClear: () => void;
  onClose: () => void;
}

export function EventFilterSheet({
  tags,
  formats,
  organizations,
  following,
  home,
  filters,
  rsvp,
  distance = true,
  onRsvpChange,
  matchCount,
  activeCount,
  onChange,
  onClear,
  onClose,
}: EventFilterSheetProps) {
  // Only the ones actually hosting something here. Following a body that runs
  // nothing is a reasonable thing to do and a useless thing to filter on.
  const followedHosts = followedHostIds(organizations, following);
  const showingFollowed = selectsExactly(filters.organizations, followedHosts);
  // Said plainly (the owner, 2026-11-03); it was "Yours".
  const yours = 'Your organizations';

  // The kinds of organization hosting something here, in the map's order.
  const hostTypes = ORGANIZATION_CATEGORIES.filter((type) =>
    organizations.some((organization) => organization.category === type.id),
  );
  const oneHost = filters.organizations.length === 1 ? (filters.organizations[0] ?? '') : '';

  const byCategory = new Map<string, { name: string; tags: EventTag[] }>();
  for (const tag of tags) {
    // At the top instead.
    if (tag.slug === CAMP_TAG) continue;
    const bucket = byCategory.get(tag.categorySlug);
    if (bucket) bucket.tags.push(tag);
    else byCategory.set(tag.categorySlug, { name: tag.categoryName, tags: [tag] });
  }

  return (
    <FilterSheetShell
      title="Filter events"
      summary={`${matchCount} event${matchCount === 1 ? '' : 's'} match right now`}
      onClose={onClose}
      onClear={onClear}
      clearCount={activeCount}
      applyLabel={`Show ${matchCount}`}
    >
      {/* Top of the sheet, unheaded: how an event is reached reads from the
          icons (the owner, 2026-11-03). */}
      <fieldset className="mb-4 flex flex-wrap gap-2">
        <legend className="sr-only">Kind of event</legend>
        {formats.map((format) => (
          <FilterChip
            key={format}
            label={FORMAT_CHIPS[format].label}
            icon={FORMAT_CHIPS[format].icon}
            on={filters.formats.includes(format)}
            onClick={() => {
              onChange(toggleFilter(filters, 'formats', format));
            }}
          />
        ))}
        {/* Always here, unlike the other tags: camps are rarely within the list's first 30 days
            and 50 miles, so the list alone would never offer them. */}
        {rsvp ? null : (
          <FilterChip
            label="Multi-day camps"
            icon={Tent}
            on={onlyCamps(filters)}
            onClick={() => {
              onChange(toggleCamps(filters));
            }}
          />
        )}
      </fieldset>

      {/* Then whose events, before which ones. One choice. These were pills on
          the page until 2026-10-10. */}
      <FilterGroup title="Your RSVP">
        {RSVP_CHOICES.map(([value, label]) => (
          <FilterChip
            key={label}
            label={label}
            on={rsvp === value}
            onClick={() => {
              onRsvpChange(value);
            }}
          />
        ))}
      </FilterGroup>

      {/* Not while an RSVP list is chosen: those lists are every date the
          member answered for (Been to, every past one), whatever the window. */}
      {rsvp ? null : (
        <FilterGroup title="When">
          {DATE_WINDOWS.map((when: DateWindow) => (
            <FilterChip
              key={when}
              label={DATE_WINDOW_LABELS[when]}
              on={filters.when === when}
              onClick={() => {
                onChange({ ...filters, when });
              }}
            />
          ))}
        </FilterGroup>
      )}

      {/* Not for an RSVP list either: what a member said yes to is theirs
          wherever it is. */}
      {rsvp || !distance ? null : (
        <DistanceFilter
          miles={filters.withinMiles}
          city={home.city}
          status={home.status}
          onChange={(withinMiles) => {
            onChange({ ...filters, withinMiles });
          }}
        />
      )}

      {/* Columns rather than a stack: most groups hold one to three chips, and
          stacked they made a tall sheet out of mostly empty space. */}
      <div className="lg:columns-2 lg:gap-x-5">
        {[...byCategory.entries()].map(([slug, group]) => (
          <FilterGroup key={slug} title={group.name}>
            {group.tags.map((tag) => (
              <FilterChip
                key={tag.slug}
                label={tag.name}
                on={filters.tags.includes(tag.slug)}
                onClick={() => {
                  onChange(toggleFilter(filters, 'tags', tag.slug));
                }}
              />
            ))}
          </FilterGroup>
        ))}

        {organizations.length > 0 ? (
          <FilterGroup title="Hosted by">
            {/* First in the group, and only when it would do something. This is
                what following an organization buys: one tap for "the calendar I
                actually care about", instead of finding five names among the
                hosts every time. It sets the ordinary host filter rather than
                being a filter of its own, so the chips below stay in agreement
                with it and pressing one of them afterwards just narrows or
                widens the set in the usual way. */}
            {followedHosts.length > 0 ? (
              <FilterChip
                label={yours}
                on={showingFollowed}
                onClick={() => {
                  onChange({
                    ...filters,
                    organizations: showingFollowed ? [] : followedHosts,
                  });
                }}
              />
            ) : null}
            {organizations.length > MOST_HOST_CHIPS
              ? null
              : organizations.map((organization) => (
                  <FilterChip
                    key={organization.id}
                    label={organization.name}
                    on={filters.organizations.includes(organization.id)}
                    onClick={() => {
                      onChange(toggleFilter(filters, 'organizations', organization.id));
                    }}
                  />
                ))}
            {organizations.length > MOST_HOST_CHIPS ? (
              // Search and the whole list in one (the owner, 2026-11-28).
              <OrganizationCombobox
                id="event-filter-host"
                label="Hosted by"
                labelClassName="sr-only"
                yours={[]}
                others={[...organizations].sort((a, b) => a.name.localeCompare(b.name))}
                value={oneHost}
                onChange={(id) => {
                  onChange({ ...filters, organizations: id ? [id] : [] });
                }}
                none={filters.organizations.length > 1 ? yours : 'Any organization'}
                className="min-h-[44px] w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 text-[1rem] text-ink outline-none focus:border-emphasis"
              />
            ) : null}
          </FilterGroup>
        ) : null}

        {hostTypes.length > 1 ? (
          <FilterGroup title="Host org type">
            {hostTypes.map((type) => (
              <FilterChip
                key={type.id}
                label={type.label}
                leading={<TypeBadge type={type} />}
                on={filters.hostTypes.includes(type.id)}
                onClick={() => {
                  onChange(toggleFilter(filters, 'hostTypes', type.id));
                }}
              />
            ))}
          </FilterGroup>
        ) : null}
      </div>

      <p className="mb-4 rounded-r-[11px] border-gold border-l-[3px] bg-gold-lt px-3.5 py-3 text-gold-ink text-[0.7875rem] leading-[1.5]">
        Events come from the organizations’ own calendars. If something is missing, it is missing
        there too.
      </p>
    </FilterSheetShell>
  );
}
