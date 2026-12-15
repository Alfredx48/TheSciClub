import { act, render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MediaReady } from '@/lib/media-ready';
import { FeedRow } from './feed-row';

function Card() {
  const ready = useContext(MediaReady);
  return (
    <button type="button" data-ready={ready}>
      Visible text
    </button>
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
});
it.each(['focus', 'scroll'])('enables later media on %s and keeps it enabled', (how) => {
  let notify: (entries: Partial<IntersectionObserverEntry>[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  render(
    <ul>
      <FeedRow eager={false}>
        <Card />
      </FeedRow>
    </ul>,
  );
  const card = screen.getByRole('button', { name: 'Visible text' });
  expect(card.dataset.ready).toBe('false');
  act(() => {
    if (how === 'focus') card.focus();
    else notify([{ isIntersecting: true }]);
  });
  expect(card.dataset.ready).toBe('true');
  expect(disconnect).toHaveBeenCalled();
});
it('loads media when observation is unavailable', () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  render(
    <ul>
      <FeedRow eager={false}>
        <Card />
      </FeedRow>
    </ul>,
  );
  expect(screen.getByRole('button').dataset.ready).toBe('true');
});
