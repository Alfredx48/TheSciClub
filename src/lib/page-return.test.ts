import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appResumed,
  FOCUS_RETURN_MS,
  holdReturn,
  onPageReturn,
  onReturnSettled,
  RETURN_WAIT_MS,
  returnPending,
} from '@/lib/page-return';

function deferred() {
  let land: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    land = resolve;
  });
  return { promise, land };
}

const stops: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
});

describe('the end of a return', () => {
  it('comes at once when no screen holds it', () => {
    const settled = vi.fn();
    stops.push(onReturnSettled(settled));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(settled).toHaveBeenCalledExactlyOnceWith(false);
    expect(returnPending()).toBe(false);
  });

  it('waits for a screen’s catch-up and the mark it sends after', async () => {
    const settled = vi.fn();
    const read = deferred();
    const mark = deferred();
    stops.push(
      onPageReturn(() => {
        holdReturn(
          read.promise.then(() => {
            holdReturn(mark.promise);
          }),
        );
      }),
      onReturnSettled(settled),
    );
    document.dispatchEvent(new Event('visibilitychange'));
    read.land();
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).not.toHaveBeenCalled();
    expect(returnPending()).toBe(true);
    mark.land();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledExactlyOnceWith(true);
    expect(returnPending()).toBe(false);
  });

  it('holds nothing outside a return, and gives up on a read that never answers', async () => {
    const settled = vi.fn();
    stops.push(onReturnSettled(settled));
    holdReturn(new Promise(() => undefined));
    expect(returnPending()).toBe(false);
    stops.push(
      onPageReturn(() => {
        holdReturn(new Promise(() => undefined));
      }),
    );
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(RETURN_WAIT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('counts a focus without visibility change only after 15 s blurred, while hidden->visible always counts', () => {
    const returned = vi.fn();
    stops.push(onPageReturn(returned));

    // Focus with no prior blur does not count.
    window.dispatchEvent(new Event('focus'));
    expect(returned).not.toHaveBeenCalled();

    // Blurred for less than 15 s without hiding does not count.
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(FOCUS_RETURN_MS - 1);
    window.dispatchEvent(new Event('focus'));
    expect(returned).not.toHaveBeenCalled();

    // Blurred for at least 15 s without hiding counts as a return.
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(FOCUS_RETURN_MS);
    window.dispatchEvent(new Event('focus'));
    expect(returned).toHaveBeenCalledTimes(1);

    // A real hidden -> visible transition always counts, even after a brief absence.
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      window.dispatchEvent(new Event('blur'));
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(2_000);
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(returned).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
    }

    // The native app's resume counts even when its web view sends only a focus.
    vi.advanceTimersByTime(2_000);
    appResumed();
    expect(returned).toHaveBeenCalledTimes(3);
  });
});
