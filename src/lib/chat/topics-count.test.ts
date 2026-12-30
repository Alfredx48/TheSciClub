import { beforeEach, expect, it, vi } from 'vitest';

const trackAction = vi.hoisted(() => vi.fn());
const answer = vi.hoisted((): { data: string; error: { message: string } | null } => ({
  data: 't1',
  error: null,
}));
vi.mock('@/lib/posthog', async (original) => ({ ...(await original<object>()), trackAction }));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: () => Promise.resolve(answer),
    from: () => ({ insert: () => ({ select: () => ({ single: () => Promise.resolve(answer) }) }) }),
  }),
}));

import { createTopic, sendPost } from '@/lib/chat/topics';

beforeEach(() => {
  trackAction.mockClear();
  answer.error = null;
});

// Beside the time an anonymous post appeared, any of these would say who wrote it.
it('counts nothing for an anonymous post or reply, sent or refused', async () => {
  await createTopic('r1', 'Words', 'Words', [], true, true);
  answer.error = { message: 'no' };
  await createTopic('r1', 'Words', 'Words', [], false, true);
  await sendPost('t1', 'm1', 'Words', [], null, true);
  expect(trackAction).not.toHaveBeenCalled();
});

it('counts a named post by fixed names alone', async () => {
  await createTopic('r1', 'Words', 'Words');
  answer.error = { message: 'no' };
  await sendPost('t1', 'm1', 'Words');
  expect(trackAction.mock.calls).toEqual([
    ['post_started'],
    ['post_published'],
    ['post_started'],
    ['post_failed'],
  ]);
});
