import { Capacitor } from '@capacitor/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_ORIGIN, shareOrigin, siteOrigin } from '@/lib/site-origin';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('siteOrigin', () => {
  it('is the page’s own origin on the website, previews and local included', () => {
    expect(siteOrigin()).toBe(window.location.origin);
  });

  it('is thesciclub.com in the store app, never capacitor://localhost', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(siteOrigin()).toBe('https://thesciclub.com');
    expect(SITE_ORIGIN).toBe('https://thesciclub.com');
  });
});

describe('shareOrigin', () => {
  // A copied event link on the test site opened live, where that event is not (2026-12-08).
  it('is the test site on the test site, and thesciclub.com everywhere else', () => {
    expect(shareOrigin()).toBe('https://thesciclub.com');
    vi.spyOn(window, 'location', 'get').mockReturnValue(
      new URL('https://tests.thesciclub.com/events') as unknown as Location,
    );
    expect(shareOrigin()).toBe('https://tests.thesciclub.com');
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(shareOrigin()).toBe('https://thesciclub.com');
  });
});
