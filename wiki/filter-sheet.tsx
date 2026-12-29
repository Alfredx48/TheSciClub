import { HandCoins, Search, Wrench } from 'lucide-react';
import { type ComponentType, type ReactNode, useId, useMemo, useState } from 'react';
import { COUNTED_SPORTS } from './counted-sports';
import { colorOf } from './families';
import { type Cost, type Filters, howMany, type List, NO_FILTERS, type Offer } from './filters';
import { byOrganization, type Kind, type Organization } from './organization';
import type * as Known from './organization-filters';
import { matching } from './organizations';
import { Sheet } from './sheet';
import { HANDCYCLING_ONLY } from './sports';

const OFFERS: readonly { id: Offer; name: string }[] = [
  { id: 'lessons', name: 'Lessons' },
  { id: 'rentals', name: 'Rentals and loans' },
  { id: 'events', name: 'Events' },
  { id: 'unknown', name: 'Not known' },
];
const COSTS: readonly { id: Cost; name: string }[] = [
  { id: 'free', name: 'Free' },
  { id: 'partly', name: 'Some things free' },
  { id: 'paid', name: 'Paid' },
  { id: 'veterans', name: 'Free for veterans' },
  { id: 'help', name: 'Scholarships or aid' },
  { id: 'unknown', name: 'Not known' },
];
/** Those that most organizations have first, and in their place whatever is chosen. */
const SPORTS_IN_ORDER = COUNTED_SPORTS.map((sport) => ({
  sport,
  of: byOrganization(matching(sport.id, '').filter(({ maker, office }) => !maker && !office))
    .length,
}))
  .toSorted((a, b) => b.of - a.of)
  .map(({ sport }) => sport);
/** Who is not somewhere to go, each with its own pin. */
const ONLY = [
  { id: 'grants', name: 'Gives grants', icon: HandCoins },
  { id: 'makers', name: `Makes ${HANDCYCLING_ONLY ? 'handcycles' : 'equipment'}`, icon: Wrench },
] as const;
const FEW_SPORTS = 6;
const TOP = 6;
const FEW_KINDS = 5;
const FOUND = 12;

const LISTS = [
  { list: 'offers', what: 'what they offer' },
  { list: 'costs', what: 'the cost' },
  { list: 'equipment', what: 'the equipment' },
] as const;

/** What is on, in words, and how many organizations are left out because nobody knows. */
export function filtersInWords(
  filters: Filters,
  known: typeof Known,
  organizations: readonly Organization[],
  kind: Kind,
): { on: string[]; leftOut: { list: List; what: string; count: number }[] } {
  const options = { offers: OFFERS, costs: COSTS, equipment: known.EQUIPMENT };
  const on = LISTS.flatMap(({ list, what }) =>
    filters[list].map((id) =>
      id === 'unknown'
        ? `${what} is not known`
        : (options[list].find((one) => one.id === id)?.name ?? ''),
    ),
  );
  const leftOut = LISTS.filter(
    ({ list }) => filters[list].length > 0 && !filters[list].some((id) => id === 'unknown'),
  ).map(({ list, what }) => ({
    list,
    what,
    count: organizations.filter((one) =>
      known.passes(one, kind, { ...filters, [list]: ['unknown'] }),
    ).length,
  }));
  if (filters.noClubs) on.push('sports clubs hidden');
  return { on, leftOut: leftOut.filter(({ count }) => count > 0) };
}

interface ChoiceProps {
  on: boolean;
  count: number;
  icon?: ComponentType<{ className?: string }>;
  /** Behind the icon: its pins' color. */
  color?: string;
  onPress: () => void;
  children: ReactNode;
}

function Choice({ on, count, icon: Icon, color, onPress, children }: ChoiceProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={count === 0 && !on}
      onClick={onPress}
      className={`flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-left font-bold disabled:opacity-60 ${on ? 'border-navy bg-navy text-white' : 'border-grey bg-paper text-ink enabled:hover:bg-tint'}`}
    >
      {Icon && (
        <span
          className="-ml-2 grid h-7 w-7 shrink-0 place-items-center rounded-full text-white"
          style={{ backgroundColor: color }}
        >
          <Icon className="h-[1.125rem] max-w-5" />
        </span>
      )}
      {children}
      <span
        className={`-mr-1.5 grid h-6 min-w-6 place-items-center rounded-full px-1.5 font-normal text-[0.9375rem] ${on ? 'bg-white text-navy' : 'bg-tint text-ink2'}`}
      >
        {count.toLocaleString('en-US')}
      </span>
    </button>
  );
}

interface GroupProps {
  title: string;
  children: ReactNode;
}

function Group({ title, children }: GroupProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-line border-b py-4 last:border-b-0">
      <h3 id={id} className="font-bold text-[1.0625rem]">
        {title}
      </h3>
      <div className="mt-2.5 flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

const plain = (words: string) => words.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, ' ');
const flip = <T,>(list: readonly T[], one: T): T[] =>
  list.includes(one) ? list.filter((other) => other !== one) : [...list, one];

interface Props {
  /** Null while it loads. */
  known: typeof Known | null;
  /** The map is always about this sport, so there is none to choose. */
  fixed: boolean;
  kind: Kind;
  words: string;
  filters: Filters;
  onKind: (kind: Kind) => void;
  onFilters: (filters: Filters) => void;
  onClose: () => void;
}

/** What narrows the map. Every choice says how many organizations it would show. */
export function FilterSheet(props: Props) {
  return (
    <Sheet title="Filters" onClose={props.onClose}>
      {props.known ? (
        <Choices {...props} known={props.known} />
      ) : (
        <p role="status" className="px-5 py-8 text-ink2">
          Loading…
        </p>
      )}
    </Sheet>
  );
}

function Choices(props: Props & { known: typeof Known }) {
  const { known, fixed, kind, words, filters, onKind, onFilters, onClose } = props;
  const [every, setEvery] = useState(false);
  const [everyKind, setEveryKind] = useState(false);
  const [looking, setLooking] = useState('');
  const { EQUIPMENT, passes } = known;

  const at = useMemo(() => {
    const listed = (of: Kind) =>
      byOrganization(matching(of, words).filter(({ maker, office }) => !maker && !office)).map(
        ([one]) => one,
      );
    const here = listed(kind);
    /** How many each choice of a list would show, given what is chosen in the others. */
    const counter = (list: List) => {
      const others = here.filter((one) => passes(one, kind, { ...filters, [list]: [] }));
      return (id: string) =>
        others.filter((one) => passes(one, kind, { ...NO_FILTERS, [list]: [id] })).length;
    };
    const equipment = counter('equipment');
    return {
      sports: new Map<Kind, number>(
        COUNTED_SPORTS.map(({ id }) => [
          id,
          listed(id).filter((one) => passes(one, id, filters)).length,
        ]),
      ),
      only: {
        grants: byOrganization(matching('grants', words)).length,
        makers: byOrganization(matching('makers', words)).length,
      },
      offers: counter('offers'),
      costs: counter('costs'),
      equipment: new Map(
        ['unknown', ...EQUIPMENT.map(({ id }) => id)].map((id) => [id, equipment(id)]),
      ),
      clubs: here.filter((one) => one.club && passes(one, kind, { ...filters, noClubs: false }))
        .length,
      shown: here.filter((one) => passes(one, kind, filters)).length,
    };
  }, [kind, words, filters, EQUIPMENT, passes]);

  const makers = kind === 'makers' || kind === 'grants';
  const sports = every
    ? SPORTS_IN_ORDER
    : SPORTS_IN_ORDER.filter(({ id }, n) => n < FEW_SPORTS || id === kind);

  const typed = plain(looking).trim().split(' ').filter(Boolean);
  const found = EQUIPMENT.filter(({ name }) =>
    typed.every((word) => ` ${plain(name)}`.includes(` ${word}`)),
  ).slice(0, FOUND);
  const top = EQUIPMENT.filter(({ named }) => named).slice(0, TOP);
  const kinds = EQUIPMENT.filter(({ id }) => !id.includes(':'));
  const chosen = EQUIPMENT.filter(
    ({ id }) => filters.equipment.includes(id) && !top.concat(kinds).some((one) => one.id === id),
  );
  const item = ({ id, name }: { id: string; name: string }) => (
    <Choice
      key={id}
      on={filters.equipment.includes(id)}
      count={at.equipment.get(id) ?? 0}
      onPress={() => {
        onFilters({ ...filters, equipment: flip(filters.equipment, id) });
      }}
    >
      {name}
    </Choice>
  );
  const nothing = howMany(filters) === 0 && (fixed || kind === null);

  return (
    <>
      <div className="px-5">
        {!fixed && !HANDCYCLING_ONLY && (
          <Group title="Sport">
            {sports.map(({ id, name, icon }) => (
              <Choice
                key={id}
                on={kind === id}
                count={at.sports.get(id) ?? 0}
                icon={icon}
                color={colorOf(id)}
                onPress={() => {
                  onKind(kind === id ? null : id);
                }}
              >
                {name}
              </Choice>
            ))}
            {!every && (
              <button
                type="button"
                onClick={() => {
                  setEvery(true);
                }}
                className="min-h-11 font-bold text-emphasis underline underline-offset-2"
              >
                All {COUNTED_SPORTS.length} sports
              </button>
            )}
          </Group>
        )}
        {!fixed && (
          <Group title="Show only">
            {ONLY.map(({ id, name, icon }) => (
              <Choice
                key={id}
                on={kind === id}
                count={at.only[id]}
                icon={icon}
                onPress={() => {
                  // What the other filters ask is not known of these.
                  onFilters(NO_FILTERS);
                  onKind(kind === id ? null : id);
                }}
              >
                {name}
              </Choice>
            ))}
          </Group>
        )}
        {!makers && (
          <>
            <Group title="Sports clubs">
              <label className="flex min-h-11 w-full cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={filters.noClubs}
                  onChange={() => {
                    onFilters({ ...filters, noClubs: !filters.noClubs });
                  }}
                  className="h-6 w-6 shrink-0 accent-navy"
                />
                <span className="font-bold">
                  Hide {at.clubs.toLocaleString('en-US')} sports clubs
                </span>
              </label>
            </Group>
            <Group title="Equipment">
              <label className="relative mb-1 block w-full">
                <span className="sr-only">Search equipment</span>
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-ink2"
                />
                <input
                  type="search"
                  value={looking}
                  onChange={(event) => {
                    setLooking(event.target.value);
                  }}
                  placeholder="For example, Bowhead or kayak"
                  className="h-12 w-full rounded-xl border border-grey bg-paper pr-3 pl-11 text-[1.0625rem] placeholder:text-ink2"
                />
              </label>
              {typed.length > 0 ? (
                found.length > 0 ? (
                  found.map(item)
                ) : (
                  <p>No organization lists this yet.</p>
                )
              ) : (
                <>
                  {chosen.map(item)}
                  <h4 className="w-full font-bold text-[0.9375rem] text-ink2">
                    Most common handcycles
                  </h4>
                  {top.map(item)}
                  <h4 className="mt-1 w-full font-bold text-[0.9375rem] text-ink2">
                    Kinds of equipment
                  </h4>
                  {kinds
                    .filter(
                      ({ id }, n) => everyKind || n < FEW_KINDS || filters.equipment.includes(id),
                    )
                    .map(item)}
                  {item({ id: 'unknown', name: 'Not known' })}
                  {!everyKind && (
                    <button
                      type="button"
                      onClick={() => {
                        setEveryKind(true);
                      }}
                      className="min-h-11 font-bold text-emphasis underline underline-offset-2"
                    >
                      All {kinds.length} kinds
                    </button>
                  )}
                </>
              )}
            </Group>
            <Group title="Lessons, rentals and events">
              {OFFERS.map(({ id, name }) => (
                <Choice
                  key={id}
                  on={filters.offers.includes(id)}
                  count={at.offers(id)}
                  onPress={() => {
                    onFilters({ ...filters, offers: flip(filters.offers, id) });
                  }}
                >
                  {name}
                </Choice>
              ))}
            </Group>
            <Group title="Cost">
              {COSTS.map(({ id, name }) => (
                <Choice
                  key={id}
                  on={filters.costs.includes(id)}
                  count={at.costs(id)}
                  onPress={() => {
                    onFilters({ ...filters, costs: flip(filters.costs, id) });
                  }}
                >
                  {name}
                </Choice>
              ))}
            </Group>
          </>
        )}
      </div>
      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-line border-t bg-paper px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={nothing}
          onClick={() => {
            onFilters(NO_FILTERS);
            if (!fixed) onKind(null);
          }}
          className="min-h-12 font-bold text-emphasis underline underline-offset-2 disabled:opacity-60"
        >
          Clear all
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-12 rounded-full bg-navy px-6 font-bold text-white"
        >
          {kind === 'makers'
            ? at.only.makers === 1
              ? 'Show 1 maker'
              : `Show ${at.only.makers} makers`
            : kind === 'grants'
              ? at.only.grants === 1
                ? 'Show 1 grant organization'
                : `Show ${at.only.grants} grant organizations`
              : at.shown === 1
                ? 'Show 1 organization'
                : `Show ${at.shown.toLocaleString('en-US')} organizations`}
        </button>
      </div>
    </>
  );
}
