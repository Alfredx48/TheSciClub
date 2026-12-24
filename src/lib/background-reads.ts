// Only opt-in background reads wait here. Visible content and writes bypass
// this queue even when another request is slow.
const secondary = new Set([
  'chat_post_view_counts',
  'chat_post_scores',
  'my_badge_counts',
  'chat_unread_count',
  'event_view_stats',
]);
const running = new Set<AbortController>();
let active = 0;
export function cancelBackgroundReads() {
  for (const controller of running) controller.abort();
  for (const cancel of [...pending.keys()]) cancel();
}
const pending = new Map<() => void, () => void>();
export async function backgroundRead(
  name: string,
  signal: AbortSignal | undefined,
  fetchNow: (bounded?: AbortSignal) => Promise<Response>,
) {
  if (!secondary.has(name)) return fetchNow();
  if (signal?.aborted) throw new DOMException('Read cancelled', 'AbortError');
  if (active >= 2) {
    await new Promise<void>((resolve, reject) => {
      function clear() {
        signal?.removeEventListener('abort', cancel);
        pending.delete(cancel);
      }
      function cancel() {
        clear();
        reject(new DOMException('Read cancelled', 'AbortError'));
      }
      if (signal?.aborted) {
        cancel();
        return;
      }
      signal?.addEventListener('abort', cancel, { once: true });
      pending.set(cancel, () => {
        clear();
        resolve();
      });
    });
  } else active++;
  const controller = new AbortController();
  running.add(controller);
  const abort = () => {
    controller.abort();
  };
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => {
    controller.abort(
      Object.assign(new DOMException('Background read timed out', 'TimeoutError'), {
        status: 408,
      }),
    );
  }, 15000);
  try {
    return await fetchNow(controller.signal);
  } finally {
    clearTimeout(timer);
    running.delete(controller);
    signal?.removeEventListener('abort', abort);
    const wake = pending.values().next().value;
    if (wake) wake();
    else active--;
  }
}
