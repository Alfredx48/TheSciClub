/**
 * A sign-in under way when the app stops waiting for it. The client saves the
 * session as soon as the answer arrives, before its caller hears of it, so a
 * check afterwards comes too late: somebody may have signed in by hand by then
 * and be replaced. The request itself is ended instead. The client takes no
 * signal for a sign-in, so the request is known by the one-time token it sends.
 */
let waited: { token: string; signal: AbortSignal } | null = null;

/** Ends the request that sends this one-time token once `signal` says so. */
export function endWhenGivenUp(token: string, signal: AbortSignal): void {
  waited = { token, signal };
}

export function endGivenUp(next: typeof fetch): typeof fetch {
  return (input, init) =>
    waited && typeof init?.body === 'string' && init.body.includes(waited.token)
      ? next(input, { ...init, signal: waited.signal })
      : next(input, init);
}
