// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { type MemberFilters, NO_MEMBER_FILTERS, passesMemberFilters } from './member-filters';
import type { AdminMember, MemberReach } from './members-admin';

const NOW = Date.parse('2026-12-03T20:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

const member = (over: Partial<AdminMember> = {}): AdminMember => ({
  id: 'm',
  displayName: 'A member',
  phone: null,
  email: 'a@example.com',
  username: null,
  type: 'peer',
  status: 'active',
  isAdmin: false,
  isSeed: false,
  city: null,
  state: 'CA',
  createdAt: ago(60),
  invitesUsed: 0,
  strikes: 0,
  ...over,
});

const reach = (ways: Partial<NonNullable<MemberReach['ways']>>, pushDevices = 0): MemberReach => ({
  pushDevices,
  homeScreenAt: null,
  // The older answer counts the Android app as the iPhone app; ways says which.
  iPhoneApp: { lastSeen: ago(1) },
  ways: {
    iPhoneApp: null,
    androidApp: null,
    homeScreen: null,
    browser: null,
    lastSeen: null,
    ...ways,
  },
});

const pass = (
  filters: Partial<MemberFilters>,
  r: MemberReach | undefined,
  m = member(),
  percent?: number,
) =>
  passesMemberFilters(
    m,
    r,
    percent === undefined ? undefined : { percent, next: null },
    { ...NO_MEMBER_FILTERS, ...filters },
    NOW,
  );

describe('passesMemberFilters', () => {
  it('tells the Android app from the iPhone app, and counts days back from now', () => {
    const android = reach({ androidApp: ago(1), lastSeen: ago(1) });
    expect(pass({ uses: ['android'] }, android)).toBe(true);
    expect(pass({ uses: ['iphone'] }, android)).toBe(false);
    expect(pass({ uses: ['website-only'] }, reach({ browser: ago(2) }))).toBe(true);
    expect(pass({ uses: ['website-only'] }, android)).toBe(false);
    // What was not read passes nothing that asks about it.
    expect(pass({ uses: ['iphone'] }, undefined)).toBe(false);
    expect(pass({ notifications: ['off'] }, undefined)).toBe(false);

    expect(pass({ seen: ['week'] }, reach({ lastSeen: ago(6.9) }))).toBe(true);
    expect(pass({ seen: ['week'] }, reach({ lastSeen: ago(7.1) }))).toBe(false);
    expect(pass({ seen: ['quiet'] }, reach({ lastSeen: ago(31) }))).toBe(true);
    expect(pass({ seen: ['quiet'] }, reach({ lastSeen: null }))).toBe(true);
    expect(pass({ seen: ['quiet'] }, reach({ lastSeen: ago(29) }))).toBe(false);
    expect(pass({ joined: ['month'] }, undefined, member({ createdAt: ago(29) }))).toBe(true);
    expect(pass({ joined: ['week'] }, undefined, member({ createdAt: ago(8) }))).toBe(false);

    expect(pass({ profile: ['half-up'] }, undefined, member(), 50)).toBe(true);
    expect(pass({ profile: ['under-half'] }, undefined, member(), 49)).toBe(true);
    expect(pass({ profile: ['complete'] }, undefined, member(), 99)).toBe(false);
    // Signed up with Google, added Apple later; a phone member has no address.
    const google = {
      ...reach({}),
      signIn: { signedUpWith: 'google', linked: ['apple', 'google'] },
    };
    expect(pass({ signIn: ['apple'] }, google)).toBe(true);
    expect(pass({ signedUp: ['google'] }, google)).toBe(true);
    expect(pass({ signedUp: ['apple'] }, google)).toBe(false);
    expect(pass({ signIn: ['apple'] }, reach({}))).toBe(false);
    expect(pass({ signIn: ['email'] }, undefined, member({ email: null }))).toBe(false);

    // Several choices in one filter: any of them; several filters: all of them.
    expect(pass({ uses: ['iphone', 'android'] }, android)).toBe(true);
    expect(pass({ signedUp: ['apple', 'google'] }, google)).toBe(true);
    expect(pass({ signedUp: ['apple', 'google'], account: ['mentor'] }, google)).toBe(false);
    expect(pass({ account: ['admin'] }, undefined, member({ isAdmin: true, type: 'mentor' }))).toBe(
      true,
    );
    expect(
      pass({ notifications: ['on'], uses: ['android'] }, reach({ androidApp: ago(1) }, 1)),
    ).toBe(true);
  });
});
