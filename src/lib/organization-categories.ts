/**
 * What kind of organization each is: a pin's colour and icon on the map, and a
 * row under Types in Layers. Colour and icon together, so telling them apart
 * never rests on colour alone. Not navy or gold, which are events' and members'.
 *
 * `icon` is an outline on a 24 by 24 grid, drawn in white on the map and in the
 * key alike.
 *
 * One kind for everybody who runs a sport, with the sports themselves under it
 * (organization-sports.ts), since 2026-12-29. The database still has the kinds
 * before that (SAVED_CATEGORIES); organization-sorting.ts turns those into these.
 */
export const ORGANIZATION_CATEGORIES = [
  {
    id: 'sports',
    label: 'Adaptive sports',
    color: '#e8590c',
    // A trophy, not a heartbeat line, which read as medical.
    icon: 'M7 4h10v4a5 5 0 0 1-10 0Z M7 6H4.5a2.5 2.5 0 0 0 3 4 M17 6h2.5a2.5 2.5 0 0 1-3 4 M12 13v4 M8 20h8 M9 17h6',
  },
  {
    id: 'peer',
    label: 'Peer support & community',
    color: '#d81b60',
    icon: 'M12 20s-7-4.500-9-9a4.800 4.800 0 0 1 9-3 4.800 4.800 0 0 1 9 3c-2 4.500-9 9-9 9Z',
  },
  {
    id: 'hospital',
    label: 'Hospitals & rehab',
    color: '#c62828',
    icon: 'M12 5v14 M5 12h14',
  },
  {
    id: 'gym',
    label: 'Recovery gyms',
    color: '#6a1b9a',
    icon: 'M6.5 6.500v11 M17.500 6.500v11 M3 9v6 M21 9v6 M6.500 12h11',
  },
  {
    id: 'funding',
    label: 'Grants & funding',
    color: '#00838f',
    icon: 'M12 3v18 M17 7c-1-2-9-3-9 1.500S17 12 17 16.500 9 21 8 17',
  },
  {
    id: 'equipment',
    label: 'Equipment',
    color: '#795548',
    icon: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z',
  },
  {
    id: 'parks',
    label: 'Parks & city recreation',
    color: '#2e7d32',
    icon: 'M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0ZM7 16v6M13 19v3M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5',
  },
  {
    id: 'veterans',
    label: 'Veterans',
    color: '#5f6b2e',
    icon: 'M12 3l2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.500 2.900 1-6.100L3.200 9.500l6.100-.9Z',
  },
] as const;

export type OrganizationCategory = (typeof ORGANIZATION_CATEGORIES)[number]['id'];

/** What the database keeps, and an administrator chooses from, until it has the kinds above. */
export const SAVED_CATEGORIES = [
  { id: 'outdoor', label: 'Outdoor adventure' },
  { id: 'team', label: 'Team sports & leagues' },
  { id: 'multi_sport', label: 'Multi-sport programs' },
  { id: 'hospital', label: 'Hospitals & rehab' },
  { id: 'gym', label: 'Recovery gyms' },
  { id: 'peer', label: 'Peer support & community' },
  { id: 'funding', label: 'Funding & equipment' },
  { id: 'veterans', label: 'Veterans' },
] as const;

export type SavedCategory = (typeof SAVED_CATEGORIES)[number]['id'];

/** The plain pin, of an organization with no type yet. */
export const NO_CATEGORY = 'none';
export const NO_CATEGORY_COLOR = '#3b4252';

/** Before a sport's id, on the pin of an organization that runs only that one. */
export const SPORT_PIN = 'sport-';

/** Everything that can be hidden, the plain pin too. */
export const ALL_TYPES: readonly string[] = [
  ...ORGANIZATION_CATEGORIES.map((type) => type.id),
  NO_CATEGORY,
];

/**
 * Whether it shows with these kinds hidden: by its own kind, or, for a hospital
 * or a city that runs sports, under Adaptive sports too.
 */
export function isShown(
  { category, sports = [] }: { category?: string | null; sports?: readonly string[] },
  hidden: ReadonlySet<string>,
): boolean {
  return !hidden.has(category ?? NO_CATEGORY) || (sports.length > 0 && !hidden.has('sports'));
}

/**
 * The Type chips in the filter, over the same hidden set as the checkboxes in
 * Layers, so the two never disagree. With nothing hidden no chip is lit; the
 * first tap shows only that type, the next adds one, and taking off the last
 * shows them all again.
 */
export function typeChipOn(hidden: ReadonlySet<string>, type: string): boolean {
  return hidden.size > 0 && !hidden.has(type);
}

export function tapTypeChip(hidden: ReadonlySet<string>, type: string): ReadonlySet<string> {
  if (hidden.size === 0) return new Set(ALL_TYPES.filter((one) => one !== type));
  const next = new Set(hidden);
  if (!next.delete(type)) next.add(type);
  return ALL_TYPES.every((one) => next.has(one)) ? new Set() : next;
}
