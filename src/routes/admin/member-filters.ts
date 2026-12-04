import type { AdminMember, MemberReach, ProfileProgress } from './members-admin';

/**
 * Admin → Members' extra filters (the owner, 2026-12-03: "filters for the member list, for who
 * has which device, profile completion %, notifications on/off if they have the app, pwa, or
 * website, any other useful filter for admins that isn't already in the peers filter"). Peers
 * already filters by level, age, organization and topics; these are what only an administrator
 * sees. Worked out here over every joined member, as Profile unfinished is: fine for a club of
 * this size.
 *
 * Several choices can be on in one filter (the owner, 2026-12-04: "allow multiple filters to be
 * applied at once"): a member passes a filter by matching any of its choices, and must pass every
 * filter that has one. None chosen is any.
 */

/** The ways into an account, as Supabase names its identities. */
type Way = 'email' | 'phone' | 'google' | 'apple';

export interface MemberFilters {
  uses: ('iphone' | 'android' | 'home-screen' | 'website-only')[];
  notifications: ('on' | 'off')[];
  profile: ('under-half' | 'half-up' | 'complete')[];
  seen: ('week' | 'month' | 'quiet')[];
  account: ('peer' | 'mentor' | 'organization' | 'admin')[];
  joined: ('week' | 'month')[];
  signIn: Way[];
  signedUp: Way[];
}

export const NO_MEMBER_FILTERS: MemberFilters = {
  uses: [],
  notifications: [],
  profile: [],
  seen: [],
  account: [],
  joined: [],
  signIn: [],
  signedUp: [],
};

type Options<K extends keyof MemberFilters> = readonly (readonly [
  MemberFilters[K][number],
  string,
])[];

const WAYS: Options<'signIn'> = [
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['google', 'Google'],
  ['apple', 'Apple'],
];

/** Each filter's label and choices, in the order they are drawn. */
export const MEMBER_FILTER_CHOICES: {
  [K in keyof MemberFilters]: { label: string; options: Options<K> };
} = {
  uses: {
    label: 'Uses',
    options: [
      ['iphone', 'iPhone app'],
      ['android', 'Android app'],
      ['home-screen', 'Home Screen app'],
      ['website-only', 'Website only'],
    ],
  },
  notifications: {
    label: 'Notifications',
    options: [
      ['on', 'On'],
      ['off', 'Off'],
    ],
  },
  profile: {
    label: 'Profile',
    options: [
      ['under-half', 'Under 50%'],
      ['half-up', '50 to 99%'],
      ['complete', 'Complete'],
    ],
  },
  seen: {
    label: 'Last seen',
    options: [
      ['week', 'Last 7 days'],
      ['month', 'Last 30 days'],
      ['quiet', 'Not in 30 days'],
    ],
  },
  account: {
    label: 'Account',
    options: [
      ['peer', 'Peer'],
      ['mentor', 'Mentor'],
      ['organization', 'Organization'],
      ['admin', 'Administrator'],
    ],
  },
  joined: {
    label: 'Joined',
    options: [
      ['week', 'Last 7 days'],
      ['month', 'Last 30 days'],
    ],
  },
  signIn: { label: 'Signs in with', options: WAYS },
  signedUp: { label: 'Signed up with', options: WAYS },
};

/** How many filters have a choice on. */
export function memberFiltersOn(filters: MemberFilters): number {
  return Object.values(filters).filter((chosen: unknown[]) => chosen.length > 0).length;
}

const DAY = 86_400_000;
const within = (at: string | null | undefined, days: number, now: number) =>
  !!at && now - new Date(at).getTime() <= days * DAY;

/** None chosen passes; otherwise any choice that holds. */
const anyOf = <T>(chosen: readonly T[], holds: (choice: T) => boolean) =>
  chosen.length === 0 || chosen.some(holds);

/**
 * Whether one member passes every filter that is on. What the club does not know (a reach or a
 * profile not read yet) passes nothing that asks about it, so a filter never shows a guess.
 */
export function passesMemberFilters(
  member: AdminMember,
  reach: MemberReach | undefined,
  profile: ProfileProgress | undefined,
  filters: MemberFilters,
  now: number = Date.now(),
): boolean {
  const ways = reach?.ways;
  const iPhone = ways ? !!ways.iPhoneApp : !!reach?.iPhoneApp;
  const android = !!ways?.androidApp;
  const homeScreen = !!(ways?.homeScreen ?? reach?.homeScreenAt);
  const band = profile
    ? profile.percent >= 100
      ? 'complete'
      : profile.percent >= 50
        ? 'half-up'
        : 'under-half'
    : null;
  const seen = ways?.lastSeen;

  return (
    anyOf(
      filters.uses,
      (u) =>
        !!reach &&
        (u === 'iphone'
          ? iPhone
          : u === 'android'
            ? android
            : u === 'home-screen'
              ? homeScreen
              : !iPhone && !android && !homeScreen),
    ) &&
    anyOf(filters.notifications, (n) => !!reach && reach.pushDevices > 0 === (n === 'on')) &&
    anyOf(filters.profile, (p) => band === p) &&
    anyOf(
      filters.seen,
      (s) =>
        !!ways &&
        (s === 'week'
          ? within(seen, 7, now)
          : s === 'month'
            ? within(seen, 30, now)
            : !within(seen, 30, now)),
    ) &&
    anyOf(filters.account, (a) => (a === 'admin' ? member.isAdmin : member.type === a)) &&
    anyOf(filters.joined, (j) => within(member.createdAt, j === 'week' ? 7 : 30, now)) &&
    // Anybody with an address can be sent a code by email, whatever else they linked.
    anyOf(filters.signIn, (w) =>
      w === 'email' ? !!member.email : !!reach?.signIn?.linked.includes(w),
    ) &&
    anyOf(filters.signedUp, (w) => reach?.signIn?.signedUpWith === w)
  );
}
