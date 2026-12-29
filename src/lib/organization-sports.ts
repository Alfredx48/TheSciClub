import {
  NO_CATEGORY,
  type OrganizationCategory,
  type SavedCategory,
  SPORT_PIN,
} from '@/lib/organization-categories';
import { organizationPageKey } from '@/lib/organization-page-key';
import sorting from '@/lib/organization-sorting.json';

/**
 * The sports of the organizations' filter: the public wiki's, by the same ids,
 * names and signs (organization-sport-icons.tsx). Some are made of several,
 * which are under them: team and court sports are tennis, basketball and more.
 *
 * Which organization runs which is in organization-sorting.json, by its name,
 * from the wiki's data; the ones the wiki does not have, by hand. The plan is
 * the database, with the kinds of organization-categories.ts. One that is not
 * in the file is read from the words of its name, description and tags. Whole
 * words: `ski` must not find "risk". A gym's bikes are therapy rather than a
 * cycling club, so `not` leaves those out.
 */
export interface OrganizationSport {
  id: string;
  label: string;
  words: RegExp;
  not?: OrganizationCategory;
  /** What it is made of. */
  parts?: readonly { id: string; label: string }[];
}

export const ORGANIZATION_SPORTS: readonly OrganizationSport[] = [
  {
    id: 'cycling',
    label: 'Cycling',
    words: /\b(hand ?cycl\w*|cycl\w*|bik\w*)\b/i,
    not: 'gym',
  },
  {
    id: 'paddling',
    label: 'Paddling',
    words: /\b(kayak\w*|canoe\w*|paddl\w*|raft\w*|rowing)\b/i,
    parts: [
      { id: 'kayaking', label: 'Kayaking' },
      { id: 'canoeing', label: 'Canoeing' },
      { id: 'rafting', label: 'Rafting' },
      { id: 'rowing', label: 'Rowing' },
    ],
  },
  {
    id: 'snow',
    label: 'Skiing and snowboarding',
    words: /\b(skis?|skiing|snowboard\w*|monoski\w*|snow ?shoe\w*|winter sports?)\b/i,
  },
  {
    id: 'trails',
    label: 'Hiking and camping',
    words: /\b(hik\w*|camping|trails?)\b/i,
  },
  {
    id: 'court',
    label: 'Team and court sports',
    words:
      /\b(team sports?|rugby|basketball|soccer|football|softball|baseball|tennis|pickleball|boccia|volleyball|lacrosse|goalball|badminton)\b/i,
    parts: [
      { id: 'table-tennis', label: 'Table tennis' },
      { id: 'tennis', label: 'Tennis' },
      { id: 'basketball', label: 'Basketball' },
      { id: 'pickleball', label: 'Pickleball' },
      { id: 'rugby', label: 'Rugby' },
      { id: 'boccia', label: 'Boccia' },
      { id: 'power-soccer', label: 'Power soccer' },
      { id: 'soccer', label: 'Soccer and football' },
      { id: 'volleyball', label: 'Volleyball' },
      { id: 'baseball', label: 'Baseball and softball' },
      { id: 'badminton', label: 'Badminton' },
      { id: 'fencing', label: 'Fencing' },
      { id: 'handball', label: 'Handball' },
      { id: 'power-hockey', label: 'Power hockey' },
      { id: 'goalball', label: 'Goalball' },
      { id: 'bowling', label: 'Bowling' },
      { id: 'lacrosse', label: 'Lacrosse' },
    ],
  },
  {
    id: 'climbing',
    label: 'Climbing',
    words: /\bclimb\w*\b/i,
  },
  {
    id: 'fitness',
    label: 'Fitness, yoga and dance',
    words: /\b(fitness|yoga|dance|martial arts)\b/i,
    parts: [
      { id: 'yoga', label: 'Yoga' },
      { id: 'dance', label: 'Dance' },
      { id: 'martial-arts', label: 'Martial arts' },
    ],
  },
  {
    id: 'shooting',
    label: 'Archery',
    words: /\barchery\b/i,
  },
  {
    id: 'surf',
    label: 'Surfing and water skiing',
    words: /\b(surf\w*|water ?ski\w*|wakeboard\w*)\b/i,
    parts: [
      { id: 'surfing', label: 'Surfing' },
      { id: 'water-skiing', label: 'Water skiing' },
      { id: 'wakeboarding', label: 'Wakeboarding' },
    ],
  },
  {
    id: 'swimming',
    label: 'Swimming and diving',
    words: /\b(swim\w*|scuba|diving|aquatics?)\b/i,
    parts: [{ id: 'scuba', label: 'Scuba diving' }],
  },
  {
    id: 'ice',
    label: 'Ice sports',
    words: /\b(sled hockey|skating|curling)\b/i,
    parts: [
      { id: 'sled-hockey', label: 'Sled hockey' },
      { id: 'curling', label: 'Curling' },
      { id: 'skating', label: 'Ice skating' },
    ],
  },
  {
    id: 'running',
    label: 'Track and racing',
    words: /\b(running|track and field|triathlon|marathons?|wheelchair racing)\b/i,
  },
  {
    id: 'golf',
    label: 'Golf',
    words: /\bgolf\w*\b/i,
  },
  {
    id: 'fishing',
    label: 'Fishing',
    words: /\bfish\w*\b/i,
  },
  {
    id: 'sailing',
    label: 'Sailing and boating',
    words: /\b(sail\w*|boating)\b/i,
  },
  {
    id: 'horses',
    label: 'Horse riding',
    words: /\b(horse\w*|equine|equestrian|therapeutic riding)\b/i,
  },
  {
    id: 'beach',
    label: 'Beach access',
    words: /\bbeach (wheel)?chairs?\b/i,
  },
];

const KINDS: Readonly<Partial<Record<string, string>>> = sorting.kinds;
const SPORTS: Readonly<Partial<Record<string, string>>> = sorting.sports;

/** Its kind today, from the one the database has. */
export function categoryOf(
  name: string,
  saved: SavedCategory | null | undefined,
): OrganizationCategory | null {
  const chosen = KINDS[organizationPageKey(name)];
  if (chosen) return chosen as OrganizationCategory;
  if (saved === 'outdoor' || saved === 'team' || saved === 'multi_sport') return 'sports';
  return saved ?? null;
}

/** The ids of its sports, and of their parts. */
export function sportsOf(organization: {
  name: string;
  description: string;
  tags: readonly string[];
  category?: string | null;
}): string[] {
  const known = SPORTS[organizationPageKey(organization.name)];
  if (known !== undefined) return known.split(' ').filter(Boolean);
  const text = [organization.name, organization.description, ...organization.tags].join(' ');
  return ORGANIZATION_SPORTS.filter(
    ({ not, words }) => (!not || not !== organization.category) && words.test(text),
  ).map(({ id }) => id);
}

/** What is drawn on its pin: its kind, or its sport where it runs just one. */
export function pinOf({
  category,
  sports = [],
}: {
  category?: string | null;
  sports?: readonly string[];
}): string {
  if (category !== 'sports') return category ?? NO_CATEGORY;
  const [only, ...more] = sports.filter((id) =>
    ORGANIZATION_SPORTS.some((sport) => sport.id === id),
  );
  return only && more.length === 0 ? `${SPORT_PIN}${only}` : category;
}
