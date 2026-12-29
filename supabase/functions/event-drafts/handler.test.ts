import { describe, expect, it, vi } from 'vitest';
import { type Deps, handle } from './handler.ts';

const KEY = 'k'.repeat(40);
const draft = {
  source: 'borp',
  id: 'borp:1:2027-01-07',
  key: 'aaaaaaaa',
  hash: 'bbbbbb',
  said: { title: 'Practice', start_time: '2027-01-08T02:00:00.000Z' },
  corrections: { location: { value: 'New gym', why: 'at the New Gym' } },
  check: { verdict: 'corrected', sources: 1, note: null, refused: [] },
  copy: null,
};
const deps = (key = KEY) =>
  ({
    key,
    toCheck: vi.fn(() => Promise.resolve('none')),
    save: vi.fn(() => Promise.resolve(1)),
    saveLists: vi.fn(() => Promise.resolve(1)),
  }) satisfies Deps;
const send = (body: unknown, to: Deps, key = KEY) =>
  handle(
    new Request('https://x.test/', {
      method: 'POST',
      headers: { 'x-event-drafts-key': key },
      body: JSON.stringify(body),
    }),
    to,
  );

describe('the event import’s one way in', () => {
  it.each([
    ['a wrong key', 'x'.repeat(40), KEY],
    ['no key', '', KEY],
    ['any key while none is set', '', ''],
    ['a key too short to be one', 'short', 'short'],
  ])('refuses %s before reading the request', async (_, given, set) => {
    const to = deps(set);
    expect((await send({ action: 'save', drafts: [draft] }, to, given)).status).toBe(401);
    expect(to.save).not.toHaveBeenCalled();
  });

  it('saves a draft of the right shape', async () => {
    const to = deps();
    expect(await (await send({ action: 'save', drafts: [draft] }, to)).json()).toEqual({
      saved: 1,
    });
    expect(to.save).toHaveBeenCalledWith([draft]);
  });

  it.each([
    ['a source it does not know', { source: 'members' }],
    ['a field a draft does not have', { approved_at: '2027-01-01T00:00:00Z' }],
    [
      'a correction said to be a person’s',
      { corrections: { title: { value: 'x', by: 'person' } } },
    ],
    ['a link that is not a web address', { said: { ...draft.said, url: 'javascript:alert(1)' } }],
    ['a draft with no start', { said: { title: 'Practice' } }],
  ])('refuses %s, and saves none of the others', async (_, change) => {
    const to = deps();
    const answer = await send({ action: 'save', drafts: [draft, { ...draft, ...change }] }, to);
    expect(answer.status).toBe(400);
    expect(to.save).not.toHaveBeenCalled();
  });

  it('takes what was missed, and nothing else with it', async () => {
    const list = { source: 'borp', read: 3, missing: [{ what: 'Chess', when: 'Jan 9', why: 'x' }] };
    const to = deps();
    await send({ action: 'lists', lists: [{ ...list, extra: [] }] }, to);
    expect(to.saveLists).toHaveBeenCalledWith([{ ...list, extra: [] }]);
    const more = { ...list, extra: [{ what: 'Chess', when: 'Jan 9', why: 'x', by: 'person' }] };
    expect((await send({ action: 'lists', lists: [more] }, to)).status).toBe(400);
  });

  it('refuses anything but its three actions', async () => {
    expect((await send({ action: 'approve', drafts: [draft] }, deps())).status).toBe(400);
  });
});
