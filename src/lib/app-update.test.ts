import { Capacitor } from '@capacitor/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APP_UPDATE_URL,
  isOlder,
  newerVersion,
  STORE_LOOKUP_COOLDOWN_MS,
  STORE_LOOKUP_URL,
  UPDATE_REQUIRED_COOLDOWN_MS,
  updateRequired,
  useNewerVersion,
  useUpdateRequired,
} from '@/lib/app-update';

vi.mock('@capacitor/app', () => ({
  App: { getInfo: () => Promise.resolve({ version: '1.7.0', build: '9' }) },
}));

const play = vi.hoisted(() => ({ build: undefined as string | undefined }));
vi.mock('@capacitor/core', async (original) => ({
  ...(await original<object>()),
  registerPlugin: () => ({ newerBuild: () => Promise.resolve({ build: play.build }) }),
}));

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
    vi.useRealTimers();
    vi.restoreAllMocks();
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

  it('checks iOS forced updates after first content and at most hourly on visibility return', async () => {
    vi.useFakeTimers();
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    let visibility: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ios: '1.0.0' }))));
    vi.stubGlobal('fetch', fetchMock);

    let painted: () => void = () => undefined;
    const ready = () =>
      new Promise<void>((resolve) => {
        painted = resolve;
      });
    renderHook(() => useUpdateRequired(ready));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      painted();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(APP_UPDATE_URL, { cache: 'no-store' });

    // Returning under an hour does not refetch.
    vi.advanceTimersByTime(UPDATE_REQUIRED_COOLDOWN_MS - 1_000);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Returning after an hour checks again.
    vi.advanceTimersByTime(1_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('on Android offers the Play Store build, by number, until Not now', async () => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const ready = () => Promise.resolve();
    play.build = '10';
    const first = renderHook(() => useNewerVersion(ready));
    await waitFor(() => {
      expect(first.result.current[0]).toBe('10');
    });
    act(() => {
      first.result.current[1]();
    });
    expect(first.result.current[0]).toBeNull();
    expect(
      await newerVersion({
        version: () => Promise.resolve('9'),
        latest: () => Promise.resolve('10'),
      }),
    ).toBeNull();
    expect(
      await newerVersion({
        version: () => Promise.resolve('9'),
        latest: () => Promise.resolve('11'),
      }),
    ).toBe('11');
    expect(fetchMock).not.toHaveBeenCalled();
    localStorage.clear();
  });

  it('checks iTunes store lookup after first content and at most every 6 hours on visibility return', async () => {
    vi.useFakeTimers();
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    const visibility: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ results: [{ version: '1.7.0' }] }))),
    );
    vi.stubGlobal('fetch', fetchMock);

    const ready = () => Promise.resolve();
    renderHook(() => useNewerVersion(ready));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(STORE_LOOKUP_URL, { cache: 'no-store' });

    vi.advanceTimersByTime(STORE_LOOKUP_COOLDOWN_MS - 1_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
