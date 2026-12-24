import { expect, it, vi } from 'vitest';
import { backgroundRead } from './background-reads';
import { forgetPaces, paceReads } from './read-pacing';

it('caps secondary calls while sends and opening reads pass through, cancels on logout', async () => {
  const release: (() => void)[] = [];
  const next = vi.fn(
    () =>
      new Promise<Response>((resolve) =>
        release.push(() => {
          resolve(new Response());
        }),
      ),
  );
  const call = paceReads(next);
  const read = (name: string) => call('/rest/v1/rpc/' + name, { method: 'POST' });
  const a = read('event_view_stats'),
    b = read('my_badge_counts'),
    c = read('chat_post_scores');
  const d = read('chat_send_once'),
    e = read('chat_thread_details');
  expect(next).toHaveBeenCalledTimes(4);
  release.shift()?.();
  await a;
  expect(next).toHaveBeenCalledTimes(5);
  const f = read('chat_unread_count');
  forgetPaces();
  await expect(f).rejects.toMatchObject({ name: 'AbortError' });
  for (const done of release) done();
  await Promise.all([b, c, d, e]);
});

it('does not start an already cancelled secondary request in a free slot', async () => {
  const controller = new AbortController();
  controller.abort();
  const next = vi.fn(() => Promise.resolve(new Response()));
  await expect(backgroundRead('my_badge_counts', controller.signal, next)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(next).not.toHaveBeenCalled();
});
