import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('keeps live credentials on the exact website and stops for the page after a quota response', async () => {
  vi.stubEnv('VITE_POSTHOG_TRIAL', '0');
  vi.stubEnv('VITE_LIVE_ANALYTICS', '1');
  vi.stubGlobal('location', new URL('https://tests.thesciclub.com'));
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 429 }));
  vi.stubGlobal('fetch', send);
  const { resolveTrialApiBase, fetchTrialIdentityResult } = await import('./transport');
  expect(resolveTrialApiBase()).toBeNull();
  vi.stubGlobal('location', new URL('https://thesciclub.com'));
  expect(resolveTrialApiBase()).toBe('');
  await fetchTrialIdentityResult('https://example.org', 'fake');
  expect(send).not.toHaveBeenCalled();
  await fetchTrialIdentityResult('', 'fake');
  await fetchTrialIdentityResult('', 'fake');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(
    '/analytics/identity',
    expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }),
  );
});

it('disables collection when both environments are enabled', async () => {
  vi.stubEnv('VITE_POSTHOG_TRIAL', '1');
  vi.stubEnv('VITE_LIVE_ANALYTICS', '1');
  expect((await import('./index')).TRIAL_ENABLED).toBe(false);
});
