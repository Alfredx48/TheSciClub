import type { AdminMember, MemberReach, ProfileProgress } from './members-admin';

/**
 * Admin → Members' extra filters (the owner, 2026-12-03: "filters for the member list, for who
 * has which device, profile completion %, notifications on/off if they have the app, pwa, or
 * website, any other useful filter for admins that isn't already in the peers filter"). Peers
 * already filters by level, age, organization and topics; these are what only an administrator
 * sees. Worked out here over every joined member, as Profile unfinished is: fine for a club of
 * this size.
 */
export interface MemberFilters {
  uses: 'any' | 'iphone' | 'android' | 'home-screen' | 'website-only';
  notifications: 'any' | 'on' | 'off';
  profile: 'any' | 'under-half' | 'half-up' | 'complete';
  seen: 'any' | 'week' | 'month' | 'quiet';
  account: 'any' | 'peer' | 'mentor' | 'organization' | 'admin';
  joined: 'any' | 'week' | 'month';
  signIn: 'any' | Way;
  signedUp: 'any' | Way;
}

/** The ways into an account, as Supabase names its identities. */
type Way = 'email' | 'phone' | 'google' | 'apple';

const WAYS: readonly (readonly [Way, string])[] = [
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['google', 'Google'],
  ['apple', 'Apple'],
];

export const NO_MEMBER_FILTERS: MemberFilters = {
  uses: 'any',
  notifications: 'any',
  profile: 'any',
  seen: 'any',
  account: 'any',
  joined: 'any',
  signIn: 'any',
  signedUp: 'any',
};

type Options<K extends keyof MemberFilters> = readonly (readonly [MemberFilters[K], string])[];

/** Each filter's label and choices, in the order they are drawn. */
export const MEMBER_FILTER_CHOICES: {
  [K in keyof MemberFilters]: { label: string; options: Options<K> };
} = {
  uses: {
    label: 'Uses',
    options: [
      ['any', 'Any way'],
      ['iphone', 'iPhone app'],
      ['android', 'Android app'],
      ['home-screen', 'Home Screen app'],
      ['website-only', 'Website only'],
    ],
  },
  notifications: {
    label: 'Notifications',
    options: [
      ['any', 'On or off'],
      ['on', 'On'],
      ['off', 'Off'],
    ],
  },
  profile: {
    label: 'Profile',
    options: [
      ['any', 'Any'],
      ['under-half', 'Under 50%'],
      ['half-up', '50 to 99%'],
      ['complete', 'Complete'],
    ],
  },
  seen: {
    label: 'Last seen',
    options: [
      ['any', 'Any time'],
      ['week', 'In the last 7 days'],
      ['month', 'In the last 30 days'],
      ['quiet', 'Not in 30 days'],
    ],
  },
  account: {
    label: 'Account',
    options: [
      ['any', 'Any'],
      ['peer', 'Peer'],
      ['mentor', 'Mentor'],
      ['organization', 'Organization'],
      ['admin', 'Administrator'],
    ],
  },
  joined: {
    label: 'Joined',
    options: [
      ['any', 'Any time'],
      ['week', 'In the last 7 days'],
      ['month', 'In the last 30 days'],
    ],
  },
  signIn: {
    label: 'Signs in with',
    options: [['any', 'Any way'], ...WAYS],
  },
  signedUp: {
    label: 'Signed up with',
    options: [['any', 'Any way'], ...WAYS],
  },
};

export function memberFiltersOn(filters: MemberFilters): number {
  return (Object.keys(filters) as (keyof MemberFilters)[]).filter((k) => filters[k] !== 'any')
    .length;
}

const DAY = 86_400_000;
const within = (at: string | null | undefined, days: number, now: number) =>
  !!at && now - new Date(at).getTime() <= days * DAY;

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

  if (filters.uses !== 'any') {
    if (!reach) return false;
    const uses =
      filters.uses === 'iphone'
        ? iPhone
        : filters.uses === 'android'
          ? android
          : filters.uses === 'home-screen'
            ? homeScreen
            : !iPhone && !android && !homeScreen;
    if (!uses) return false;
  }
  if (filters.notifications !== 'any') {
    if (!reach) return false;
    if (reach.pushDevices > 0 !== (filters.notifications === 'on')) return false;
  }
  if (filters.profile !== 'any') {
    if (!profile) return false;
    const p = profile.percent;
    const band = p >= 100 ? 'complete' : p >= 50 ? 'half-up' : 'under-half';
    if (band !== filters.profile) return false;
  }
  if (filters.seen !== 'any') {
    if (!ways) return false;
    const seen = ways.lastSeen;
    if (filters.seen === 'week' && !within(seen, 7, now)) return false;
    if (filters.seen === 'month' && !within(seen, 30, now)) return false;
    if (filters.seen === 'quiet' && within(seen, 30, now)) return false;
  }
  if (filters.account !== 'any') {
    if (filters.account === 'admin' ? !member.isAdmin : member.type !== filters.account) {
      return false;
    }
  }
  if (
    filters.joined !== 'any' &&
    !within(member.createdAt, filters.joined === 'week' ? 7 : 30, now)
  ) {
    return false;
  }
  if (filters.signIn !== 'any') {
    // Anybody with an address can be sent a code by email, whatever else they linked.
    if (filters.signIn === 'email') {
      if (!member.email) return false;
    } else if (!reach?.signIn?.linked.includes(filters.signIn)) return false;
  }
  if (filters.signedUp !== 'any' && reach?.signIn?.signedUpWith !== filters.signedUp) return false;
  return true;
}
