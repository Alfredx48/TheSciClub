import { afterEach, describe, expect, it } from 'vitest';
import { forgetShareRef, heldShareRef, holdShareRef, pathOf, takeRef, withRef } from './share-refs';

describe('share refs', () => {
  afterEach(() => {
    forgetShareRef();
  });

  it('adds the ref beside what a link already carries, takes it out again, and keeps only the page', () => {
    const invite = withRef('https://thesciclub.com/join?code=abc#top', '0123456789ab');
    expect(invite).toBe('https://thesciclub.com/join?code=abc&ref=0123456789ab#top');
    expect(takeRef(invite)).toEqual({ ref: '0123456789ab', rest: '/join?code=abc#top' });
    expect(withRef('/chat/rooms/r', '0123456789ab')).toBe('/chat/rooms/r?ref=0123456789ab');
    // No ref: the link as it was.
    expect(withRef('https://thesciclub.com/e/walk', null)).toBe('https://thesciclub.com/e/walk');
    expect(pathOf('https://thesciclub.com/e/walk?x=1')).toBe('/e/walk?x=1');
  });

  it('keeps a ref for somebody joining for a month, then lets it go', () => {
    const at = Date.UTC(2026, 10, 28);
    holdShareRef('0123456789ab', at);
    expect(heldShareRef(at + 29 * 86_400_000)).toBe('0123456789ab');
    expect(heldShareRef(at + 31 * 86_400_000)).toBeNull();
    // Let go, not just unread.
    expect(heldShareRef(at)).toBeNull();
  });
});
