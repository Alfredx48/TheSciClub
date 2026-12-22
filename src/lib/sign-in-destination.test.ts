import { beforeEach, describe, expect, it } from 'vitest';
import {
  arrivalDestination,
  forgetDestination,
  heldDestination,
  holdDestination,
  joinedDestination,
  signInDestination,
  signInDoor,
  signInDoorFor,
} from '@/lib/sign-in-destination';

describe('shared links through sign-in', () => {
  it('preserves path, query and fragment through the sign-in door', () => {
    const destination = '/chat/t/thread?reply=post#message';
    expect(signInDestination(signInDoor(destination).split('?').slice(1).join('?'))).toBe(
      destination,
    );
  });
  it.each([
    'https://elsewhere.example',
    '//elsewhere.example',
    '/.//elsewhere.example/x',
    '/a/..//elsewhere.example/x',
    '/\\elsewhere.example',
    '/join',
    '/chat/../join',
    '\n/home',
  ])('refuses an unsafe or looping return address %s', (next) => {
    expect(signInDestination(new URLSearchParams({ next }).toString())).toBe('/home');
  });
  it('defaults an ordinary sign-in to Home', () => {
    expect(signInDestination('')).toBe('/home');
  });
  // The owner, 2026-11-16: an administrator's shared topic lets people join
  // for 24 hours, so its code has to reach the join page, which reads ?from=.
  it('takes a shared link’s code to the join page, and leaves it off the way back', () => {
    const door = signInDoorFor('/chat/rooms/r/topics/t', '?post=p&from=abc123', '#reply');
    const params = new URLSearchParams(door.split('?')[1]);
    expect(params.get('from')).toBe('abc123');
    expect(signInDestination(`?${params.toString()}`)).toBe('/chat/rooms/r/topics/t?post=p#reply');
    expect(signInDoorFor('/home', '', '')).toBe(signInDoor('/home'));
  });
});

// The owner, 2026-10-28: a shared link survives asking for an invite.
describe('a destination kept on this device', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('is used when the address carries none, until it is reached', () => {
    holdDestination('/chat/rooms/general/topics/t1?post=p1');
    expect(arrivalDestination('?invite=abc')).toBe('/chat/rooms/general/topics/t1?post=p1');
    expect(arrivalDestination('?next=%2Fevents%2Fe1')).toBe('/events/e1');
    forgetDestination();
    expect(arrivalDestination('?invite=abc')).toBe('/home');
  });

  // The owner, 2026-12-08: "Why am I sent to the me tab when I finish
  // onboarding it should go to home".
  it('keeps no tab of its own, so joining after signing out on Me ends on Home', () => {
    holdDestination('/me');
    holdDestination('/me?tab=account');
    expect(heldDestination()).toBeNull();
    expect(arrivalDestination('')).toBe('/home');
    window.localStorage.setItem(
      'sciclub.destination',
      JSON.stringify({ to: '/me', at: Date.now() }),
    );
    expect(heldDestination()).toBeNull();
    expect(joinedDestination('/me')).toBe('/home');
    expect(joinedDestination('/events/')).toBe('/home');
    expect(joinedDestination('/events/e1')).toBe('/events/e1');
    expect(joinedDestination('/messages')).toBe('/messages');
  });

  it('keeps nothing unsafe, and forgets one a month old', () => {
    holdDestination('https://elsewhere.example/steal');
    expect(heldDestination()).toBeNull();
    holdDestination('/chat/rooms/general/topics/t1');
    expect(heldDestination(Date.now() + 31 * 86_400_000)).toBeNull();
  });
});
