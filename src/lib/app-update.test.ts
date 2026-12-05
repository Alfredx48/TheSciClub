import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOlder, newerVersion, STORE_LOOKUP_URL, updateRequired } from '@/lib/app-update';

describe('the iPhone app update check', () => {
  it('compares versions as numbers, part by part', () => {
    expect(isOlder('1.2.9', '1.2.10')).toBe(true);
    expect(isOlder('1.10.0', '1.9.0')).toBe(false);
    expect(isOlder('1.3', '1.3.0')).toBe(false);
    expect(isOlder('1.3.0', '1.3.0')).toBe(false);
    expect(isOlder('0.9.9', '1.0.0')).toBe(true);
  });

  it('asks for an update only when the oldest working version is above this one, and lets the app open when it cannot tell', async () => {
    const version = () => Promise.resolve('1.2.0');
    expect(await updateRequired({ version, oldest: () => Promise.resolve('1.3.0') })).toBe(true);
    expect(await updateRequired({ version, oldest: () => Promise.resolve('1.2.0') })).toBe(false);
    expect(await updateRequired({ version, oldest: () => Promise.resolve(null) })).toBe(false);
    expect(
      await updateRequired({ version, oldest: () => Promise.reject(new Error('offline')) }),
    ).toBe(false);
  });

  it('offers a newer store version until Not now, and again for a still newer one', async () => {
    const version = () => Promise.resolve('1.6.1');
    const store = (v: string | null) => () => Promise.resolve(v);
    const none = () => null;
    expect(await newerVersion({ version, latest: store('1.7.0'), putOff: none })).toBe('1.7.0');
    expect(await newerVersion({ version, latest: store('1.6.1'), putOff: none })).toBeNull();
    expect(await newerVersion({ version, latest: store(null), putOff: none })).toBeNull();
    expect(
      await newerVersion({ version, latest: store('1.7.0'), putOff: () => '1.7.0' }),
    ).toBeNull();
    expect(await newerVersion({ version, latest: store('1.8.0'), putOff: () => '1.7.0' })).toBe(
      '1.8.0',
    );
    expect(
      await newerVersion({
        version,
        latest: () => Promise.reject(new Error('offline')),
        putOff: none,
      }),
    ).toBeNull();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks Apple afresh each time, past its day-long cache header, so a new release shows the same day', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ results: [{ version: '1.8.0' }] }))),
    );
    vi.stubGlobal('fetch', fetchMock);
    const version = () => Promise.resolve('1.7.0');
    expect(await newerVersion({ version, putOff: () => null })).toBe('1.8.0');
    expect(fetchMock).toHaveBeenCalledWith(STORE_LOOKUP_URL, { cache: 'no-store' });
  });
});
