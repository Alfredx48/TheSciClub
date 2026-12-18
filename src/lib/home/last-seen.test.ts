import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forgetLastSeen,
  homeGeneration,
  homeRefreshDelay,
  lastHomeFeed,
  lastHomePreview,
  lastMember,
  rememberMember,
  saveHomeFeed,
  saveHomePreview,
} from '@/lib/home/last-seen';
import { directoryChanged, forgetSharedReads } from '@/lib/shared-reads';
import { sessionStorageKey } from '@/lib/url-session';

// The owner, 2026-11-21: the app opens on what this device last saw. Only for
// the member whose session it holds, and nothing of theirs after sign-out.
const URL = 'https://test-ref.supabase.co';

describe('what this device last saw', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', URL);
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
  });

  it('rejects full feeds and previews started before a block', () => {
    const generation = homeGeneration();
    directoryChanged();
    saveHomeFeed('u1', [1], generation);
    saveHomePreview('u1', [1], generation);
    expect(lastHomeFeed('u1')).toBeNull();
    expect(lastHomePreview('u1')).toBeNull();
  });

  const signedInAs = (id: string | null) => {
    if (id) localStorage.setItem(sessionStorageKey(URL), JSON.stringify({ user: { id } }));
    else localStorage.removeItem(sessionStorageKey(URL));
  };

  it('lets in only the member whose session this device holds', () => {
    rememberMember({ userId: 'u1', isAdmin: false, displayName: 'Jan' });
    signedInAs('u1');
    expect(lastMember()).toEqual({ userId: 'u1', isAdmin: false, displayName: 'Jan' });
    signedInAs('u2');
    expect(lastMember()).toBeNull();
    signedInAs(null);
    expect(lastMember()).toBeNull();
  });

  it('keeps each member their own feed, and forgets every one at sign-out', () => {
    saveHomeFeed('u1', [{ id: 't1' }]);
    saveHomeFeed('u2', [{ id: 't2' }]);
    expect(lastHomeFeed('u1')).toEqual([{ id: 't1' }]);
    expect(lastHomeFeed('u3')).toBeNull();
    rememberMember({ userId: 'u1', isAdmin: true, displayName: null });
    forgetLastSeen();
    signedInAs('u1');
    expect(lastMember()).toBeNull();
    expect(lastHomeFeed('u1')).toBeNull();
    expect(lastHomeFeed('u2')).toBeNull();
  });

  it('keeps interrupted previews separate, short-lived and subject to block invalidation', () => {
    saveHomePreview('u1', [{ id: 't1' }]);
    expect(lastHomePreview('u1')).toEqual([{ id: 't1' }]);
    expect(lastHomePreview('u2')).toBeNull();
    expect(lastHomeFeed('u1')).toBeNull();
    expect(homeRefreshDelay('u1')).toBe(0);
    directoryChanged();
    expect(lastHomePreview('u1')).toBeNull();
    saveHomePreview('u1', [{}]);
    saveHomeFeed('u1', []);
    expect(lastHomePreview('u1')).toBeNull();
    localStorage.setItem(
      'club:home-preview:u1',
      JSON.stringify({ at: Date.now() - 61000, rows: [{}] }),
    );
    expect(lastHomePreview('u1')).toBeNull();
  });

  it('paces only a recent non-empty feed belonging to this member', () => {
    saveHomeFeed('u1', [{ id: 't1' }]);
    expect(homeRefreshDelay('u1')).toBeGreaterThanOrEqual(11000);
    expect(homeRefreshDelay('u2')).toBe(0);
    saveHomeFeed('u1', []);
    expect(homeRefreshDelay('u1')).toBe(0);
    localStorage.setItem(
      'club:home-feed:u1',
      JSON.stringify({ at: Date.now() - 11_000, rows: [{}] }),
    );
    expect(homeRefreshDelay('u1')).toBeGreaterThanOrEqual(1500);
    localStorage.setItem(
      'club:home-feed:u1',
      JSON.stringify({ at: Date.now() - 61_000, rows: [{}] }),
    );
    expect(homeRefreshDelay('u1')).toBe(0);
  });

  it('does not open on a feed more than a week old', () => {
    localStorage.setItem(
      'club:home-feed:u1',
      JSON.stringify({ at: Date.now() - 8 * 24 * 60 * 60 * 1000, rows: [{ id: 't1' }] }),
    );
    expect(lastHomeFeed('u1')).toBeNull();
  });

  it('clears cached home feeds on block (directoryChanged) and clears everything on forgetSharedReads', () => {
    rememberMember({ userId: 'u1', isAdmin: false, displayName: 'Jan' });
    saveHomeFeed('u1', [{ id: 't1' }]);
    signedInAs('u1');

    directoryChanged();
    expect(lastHomeFeed('u1')).toBeNull();
    expect(lastMember()).toEqual({ userId: 'u1', isAdmin: false, displayName: 'Jan' });

    saveHomeFeed('u1', [{ id: 't1' }]);
    forgetSharedReads();
    expect(lastHomeFeed('u1')).toBeNull();
    expect(lastMember()).toBeNull();
  });
});
