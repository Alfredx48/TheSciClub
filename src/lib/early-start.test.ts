import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeEarlyStart } from '@/lib/early-start';
import INDEX_HTML from '../../index.html?raw';

const EARLY_SCRIPT =
  [...INDEX_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1] ?? '')
    .find((s) => s.includes('__clubEarly')) ?? '';

function runEarlyScript(pathname: string) {
  window.history.replaceState({}, '', pathname);
  const meta = document.createElement('meta');
  meta.name = 'club-data';
  meta.content = 'https://proj.supabase.co';
  meta.dataset.key = 'anon-key';
  document.head.appendChild(meta);
  localStorage.setItem(
    'sb-proj-auth-token',
    JSON.stringify({
      access_token: 'tok',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'u1' },
    }),
  );
  const urls: string[] = [];
  const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    urls.push(url);
    return Promise.resolve(
      new Response(JSON.stringify([{ id: 'u1', status: 'active' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });
  try {
    // Runs index.html's inline early-start script directly in jsdom.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    (new Function(EARLY_SCRIPT) as () => void)();
  } finally {
    meta.remove();
    localStorage.removeItem('sb-proj-auth-token');
    fetchSpy.mockRestore();
  }
  return urls;
}

// The owner, 2026-11-21: Home's door check and feed asked for by index.html.
describe('the reads index.html starts', () => {
  afterEach(() => {
    window.__clubEarly = undefined;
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

  it('starts the member read without home_feed on a non-Home path', async () => {
    const urls = runEarlyScript('/events/event-123');
    expect(urls).toEqual([
      'https://proj.supabase.co/rest/v1/members?select=id,is_admin,display_name,status&id=eq.u1',
    ]);
    const early = takeEarlyStart('u1');
    expect(await early?.member).toEqual({ id: 'u1', status: 'active' });
    expect(await early?.feed).toBeNull();
  });

  it('starts both the member read and home_feed on / and /home', () => {
    for (const path of ['/', '/home']) {
      window.__clubEarly = undefined;
      const urls = runEarlyScript(path);
      expect(urls).toEqual([
        'https://proj.supabase.co/rest/v1/members?select=id,is_admin,display_name,status&id=eq.u1',
        'https://proj.supabase.co/rest/v1/rpc/home_feed',
      ]);
    }
  });
});
