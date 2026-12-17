import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { forgetSurveyCache, SurveyCard } from './survey-card';

const rpc = vi.hoisted(() => vi.fn().mockResolvedValue({ data: null, error: null }));
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }));

afterEach(() => {
  forgetSurveyCache();
  vi.useRealTimers();
});

it('cancels a fleeting Home visit but still checks for a survey after the feed settles', async () => {
  vi.useFakeTimers();
  const ready = () => Promise.resolve();
  const first = render(<SurveyCard ready={ready} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  first.unmount();
  render(<SurveyCard ready={ready} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1199);
  });
  expect(rpc).not.toHaveBeenCalled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith('my_survey');
});
