import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TrialTools } from '@/lib/trial-contract';

const trial = vi.hoisted(
  (): { tools: TrialTools } & Record<
    'trackAction' | 'trialExposed' | 'trialSurvey',
    ReturnType<typeof vi.fn>
  > => ({
    tools: { flag: false, variant: null, survey: false },
    trackAction: vi.fn(),
    trialExposed: vi.fn(),
    trialSurvey: vi.fn(),
  }),
);
vi.mock('@/lib/posthog', () => ({ ...trial, useTrialTools: () => trial.tools }));

import TrialCard from '@/routes/home/trial-cards';

let see: (on: boolean, ratio?: number) => void = () => undefined;
let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    hidden ? 'hidden' : 'visible',
  );
  localStorage.clear();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        callback: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void,
      ) {
        see = (on, ratio = on ? 1 : 0) => {
          callback([{ isIntersecting: on, intersectionRatio: ratio }]);
        };
      }
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

const show = (kind: 'shortcut' | 'survey') =>
  render(
    <MemoryRouter>
      <TrialCard kind={kind} />
    </MemoryRouter>,
  );

it('counts a label as shown only once it has been on screen for a second', () => {
  trial.tools = { flag: false, variant: null, survey: false };
  const none = show('shortcut');
  expect(none.container).toBeEmptyDOMElement();
  none.unmount();

  trial.tools = { flag: false, variant: 'variant', survey: false };
  show('shortcut');
  see(true);
  wait(500);
  see(false);
  wait(2000);
  expect(trial.trialExposed).not.toHaveBeenCalled();
  see(true);
  wait(1000);
  expect(trial.trialExposed).toHaveBeenCalledTimes(1);
});

it('counts nothing for a sliver, a hidden app, or words swapped before their second is up', () => {
  trial.tools = { flag: false, variant: 'control', survey: false };
  const { rerender } = show('shortcut');
  const app = (away: boolean) => {
    hidden = away;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  see(true, 0.01);
  wait(1500);
  see(true, 0.5);
  wait(900);
  app(true);
  wait(1500);
  app(false);
  wait(900);
  trial.tools = { flag: false, variant: 'variant', survey: false };
  rerender(
    <MemoryRouter>
      <TrialCard kind="shortcut" />
    </MemoryRouter>,
  );
  wait(1500);
  expect(trial.trialExposed).not.toHaveBeenCalled();
  see(true, 0.5);
  wait(1000);
  expect(trial.trialExposed).toHaveBeenCalledTimes(1);
});

it('asks once on this device, and sends only the choice', () => {
  trial.tools = { flag: false, variant: null, survey: true };
  const first = show('survey');
  see(true);
  wait(1000);
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  expect(screen.getByRole('status')).toHaveTextContent('Thank you');
  expect(trial.trialSurvey.mock.calls).toEqual([['shown'], ['no']]);
  first.unmount();
  expect(show('survey').container).toBeEmptyDOMElement();
});
