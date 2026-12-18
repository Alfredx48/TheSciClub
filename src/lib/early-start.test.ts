import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeEarlyStart } from '@/lib/early-start';
import { OWN_ROW_COLUMNS, ownRowChanged, readOwnRow, seedOwnRow } from '@/lib/own-row';
import SHELL from '../../index.html?raw';

const EARLY_SCRIPT =
  [...SHELL.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1] ?? '')
    .find((script) => script.includes('__clubEarly')) ?? '';

// The owner, 2026-11-21: Home's door check and feed asked for by index.html.
describe('the reads index.html starts', () => {
  afterEach(() => {
    window.__clubEarly = undefined;
    ownRowChanged();
    vi.restoreAllMocks();
    document.querySelector('meta[name="club-data"]')?.remove();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  const start = (user: string, at = Date.now()) => {
    window.__clubEarly = {
      user,
      at,
      member: Promise.resolve([{ id: user, status: 'active' }]),
      feed: Promise.resolve([{ id: 'topic' }]),
    };
  };

  it('are taken once, and only for the member whose session started them', async () => {
    start('u1');
    expect(takeEarlyStart('u2')).toBeUndefined();
    // Gone once looked at, even by somebody else.
    expect(takeEarlyStart('u1')).toBeUndefined();
    start('u1');
    const early = takeEarlyStart('u1');
    expect(await early?.member).toEqual({ id: 'u1', status: 'active' });
    expect(await early?.feed).toEqual([{ id: 'topic' }]);
    expect(takeEarlyStart('u1')).toBeUndefined();
  });

  it.each([429, 500, 503, 504])('does not replay a busy Home request (%i)', async (status) => {
    start('u1');
    // index.html rejects with the numeric response status.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    if (window.__clubEarly) window.__clubEarly.feed = Promise.reject(status);
    expect(await takeEarlyStart('u1')?.feed).toEqual({ failed: 'busy' });
  });

  it('are not taken once the page has been open a while', () => {
    start('u1', Date.now() - 60_000);
    expect(takeEarlyStart('u1')).toBeUndefined();
  });

  it('say there is no row, not a member yet, and leave a failed feed to be read again', async () => {
    window.__clubEarly = {
      user: 'u1',
      at: Date.now(),
      member: Promise.resolve([]),
      feed: Promise.reject(new Error('401')),
    };
    const early = takeEarlyStart('u1');
    expect(await early?.member).toBeNull();
    expect(await early?.feed).toBeNull();
  });

  it('start on / as well as /home with every own-row column, and seed own-row only for a full row', async () => {
    const meta = document.createElement('meta');
    meta.name = 'club-data';
    meta.content = 'https://example.supabase.co';
    meta.dataset.key = 'test-key';
    document.head.append(meta);
    localStorage.setItem(
      'sb-example-auth-token',
      JSON.stringify({
        access_token: 'tok',
        user: { id: 'u1' },
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      }),
    );

    const urls: string[] = [];
    const fullRow = Object.fromEntries(OWN_ROW_COLUMNS.map((c) => [c, null])) as Record<
      string,
      unknown
    >;
    fullRow.id = 'u1';
    fullRow.status = 'active';
    const fetchMock = vi.spyOn(window, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      urls.push(url);
      return Promise.resolve(
        new Response(
          JSON.stringify(
            url.includes('/rpc/home_first_cards')
              ? { member: fullRow, cards: [{ id: 'card' }] }
              : [fullRow],
          ),
          { status: 200 },
        ),
      );
    });

    const runEarlyScript = () => {
      // Runs the inline <script> from index.html directly against jsdom's globals.
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const run = new Function(EARLY_SCRIPT) as () => void;
      run();
    };

    // Opening on / (installed app start_url) runs the early start.
    window.history.replaceState(null, '', '/');
    runEarlyScript();
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/rest/v1/rpc/home_first_cards');

    const early = takeEarlyStart('u1');
    expect(early).toBeDefined();
    if (!early) throw new Error('expected early start');
    expect(await early.feed).toEqual([{ id: 'card' }]);
    const seeded = await seedOwnRow(early.member, early.at);
    expect(seeded?.error).toBeNull();
    // readOwnRow reuses the seeded row without calling Supabase.
    const reused = await readOwnRow(['id', 'photo_path']);
    expect(reused).toEqual(seeded);

    // A partial row is never kept in own-row's cache.
    ownRowChanged();
    const partial = await seedOwnRow(Promise.resolve({ id: 'u1', status: 'active' }));
    expect(partial).toBeUndefined();

    // With a stored feed the app only needs the member check on reload.
    urls.length = 0;
    localStorage.setItem(
      'club:home-feed:u1',
      JSON.stringify({ at: Date.now(), rows: [{ id: 'saved' }] }),
    );
    window.history.replaceState(null, '', '/home');
    runEarlyScript();
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/rest/v1/members?select=');
    expect(await takeEarlyStart('u1')?.feed).toBeNull();
    for (const unusable of [
      'bad JSON',
      JSON.stringify({ at: Date.now(), rows: [] }),
      JSON.stringify({ at: Date.now() - 8 * 86400000, rows: [{ id: 'expired' }] }),
    ]) {
      localStorage.setItem('club:home-feed:u1', unusable);
      runEarlyScript();
      expect(await takeEarlyStart('u1')?.feed).toEqual([{ id: 'card' }]);
    }
    localStorage.removeItem('club:home-feed:u1');

    localStorage.setItem(
      'club:home-preview:u1',
      JSON.stringify({ at: Date.now(), rows: [{ id: 'first' }] }),
    );
    runEarlyScript();
    expect(urls.at(-1)).toContain('/rest/v1/members?select=');
    expect(await takeEarlyStart('u1')?.feed).toBeNull();
    localStorage.removeItem('club:home-preview:u1');

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ member: null, cards: null })));
    runEarlyScript();
    expect(await takeEarlyStart('u1')?.feed).toEqual([]);

    // A missing RPC during rollout must allow the normal member and feed reads.
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    runEarlyScript();
    const unavailable = takeEarlyStart('u1');
    await expect(unavailable?.member).rejects.toBe(404);
    expect(await unavailable?.feed).toBeNull();

    // Any other path starts the member read only, not home_feed (a link or a
    // notification opens a conversation or an event cold).
    urls.length = 0;
    window.__clubEarly = undefined;
    window.history.replaceState(null, '', '/events/e1');
    runEarlyScript();
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/rest/v1/members?select=');
    const select = new URL(urls[0] ?? '').searchParams.get('select')?.split(',') ?? [];
    expect(select).toEqual([...OWN_ROW_COLUMNS]);
    const other = takeEarlyStart('u1');
    expect(other?.member).toBeDefined();
    expect(await other?.feed).toBeNull();
  });
});
