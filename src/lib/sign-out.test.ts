import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Signed photograph URLs are kept across reloads (src/lib/chat/attachments.ts),
 * signed under one member's session. Signing out has to forget them, or the
 * next person on the phone is handed the last one's for up to an hour.
 */

const auth = vi.hoisted((): { error: { message: string } | null; options: unknown } => ({
  error: null,
  options: undefined,
}));

vi.mock('@/lib/push/notifications', () => ({ forgetThisDevice: () => Promise.resolve() }));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      signOut: (options: unknown) => {
        auth.options = options;
        return Promise.resolve({ error: auth.error });
      },
    },
  }),
}));

const { signOut } = await import('@/lib/account');
const { keptForTest, openConversationCache, setKeptConversationsForTest } = await import(
  '@/lib/chat/device-cache'
);
const { IDBFactory } = await import('fake-indexeddb');
await import('@/lib/organizations');
await import('@/lib/organization-descriptions');

const KEPT = 'thesciclub.signed-photos';
const KEPT_ORGS = 'thesciclub.organizations';
const KEPT_ORG_DESCS = 'club:organization-descriptions';

beforeEach(() => {
  auth.error = null;
  auth.options = undefined;
  localStorage.setItem(
    KEPT,
    JSON.stringify({ 'seed/a.webp': { url: 'https://signed.test/a', until: Date.now() + 60_000 } }),
  );
  localStorage.setItem(KEPT_ORGS, JSON.stringify({ at: Date.now(), organizations: [] }));
  localStorage.setItem(KEPT_ORG_DESCS, JSON.stringify({ at: Date.now(), byId: {} }));
});

describe('signOut', () => {
  it("signs out this device only, leaving the member's others signed in", async () => {
    await signOut();
    expect(auth.options).toEqual({ scope: 'local' });
  });

  it('forgets the photograph URLs and device caches kept for this member', async () => {
    expect(await signOut()).toEqual({ ok: true });
    expect(localStorage.getItem(KEPT)).toBeNull();
    expect(localStorage.getItem(KEPT_ORGS)).toBeNull();
    expect(localStorage.getItem(KEPT_ORG_DESCS)).toBeNull();
  });

  it('forgets the conversations kept on the device', async () => {
    const kept = openConversationCache({ idb: new IDBFactory() });
    setKeptConversationsForTest(kept);
    await kept.idle();
    try {
      await kept.write(keptForTest('me', 't1'), kept.token());
      expect(await kept.read('me', 't1')).toBeDefined();
      expect(await signOut()).toEqual({ ok: true });
      expect(await kept.read('me', 't1')).toBeUndefined();
    } finally {
      setKeptConversationsForTest(null);
    }
  });

  it('keeps them while the member is, in fact, still signed in', async () => {
    auth.error = { message: 'network down' };
    expect((await signOut()).ok).toBe(false);
    expect(localStorage.getItem(KEPT)).not.toBeNull();
  });
});
