import { expect, it, vi } from 'vitest';

vi.mock('@/lib/standalone', async (original) => ({
  ...(await original<object>()),
  isStandalone: () => true,
}));

it('a hand-off given up on while its code is being verified saves no session', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://club.example');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'key');
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  const now = Math.floor(Date.now() / 1000);
  const session = {
    access_token: `${part({ alg: 'HS256' })}.${part({ sub: 'u1', exp: now + 3600 })}.c2ln`,
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    user: { id: 'u1' },
  };
  const json = (body: object) =>
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  let answer: (() => void) | undefined;
  const sent = vi.fn((input: string | URL, init?: RequestInit) => {
    if (!input.toString().includes('/verify'))
      return Promise.resolve(json({ token_hash: 'hash-1' }));
    // As the browser does it: ended by the signal, or answered.
    return new Promise<Response>((resolve, reject) => {
      answer = () => {
        resolve(json(session));
      };
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('', 'AbortError'));
      });
    });
  });
  vi.stubGlobal('fetch', sent);
  const { HANDOFF_COOKIE, takeHandoff } = await import('@/lib/home-screen-handoff');
  const { getSupabase } = await import('@/lib/supabase');

  for (const late of [true, false]) {
    sent.mockClear();
    // biome-ignore lint/suspicious/noDocumentCookie: the test plays iOS copying the cookie in.
    document.cookie = `${HANDOFF_COOKIE}=${'c'.repeat(43)}; Path=/`;
    const givenUp = new AbortController();
    const taken = takeHandoff(givenUp.signal);
    await vi.waitFor(() => {
      expect(sent).toHaveBeenCalledTimes(2);
    });
    if (late) givenUp.abort();
    answer?.();
    expect(await taken).toBe(late ? 'refused' : 'signed-in');
    const { data } = await getSupabase().auth.getSession();
    expect(data.session?.user.id).toBe(late ? undefined : 'u1');
  }
});
