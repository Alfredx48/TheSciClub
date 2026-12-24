import { expect, it, vi } from 'vitest';
import { forgetSharedReads } from '../shared-reads';
import { discardIdentity, draftIdentity, forgetPendingSends, pendingSend } from './pending-send';

it('matches only the same draft and forgets it on logout', async () => {
  const first = await pendingSend(['a', 't', 'hello']);
  first.write('key');
  expect((await pendingSend(['a', 't', 'hello'])).read()).toBe('key');
  expect((await pendingSend(['b', 't', 'hello'])).read()).toBeFalsy();
  expect((await pendingSend(['a', 't', 'edited'])).read()).toBeFalsy();
  forgetSharedReads();
  expect(first.current()).toBe(true);
  forgetPendingSends();
  expect(first.current()).toBe(false);
  expect((await pendingSend(['a', 't', 'hello'])).read()).toBeFalsy();
});

it('a new draft with identical text gets a fresh send identity', () => {
  const id = draftIdentity('member:thread:1');
  expect(draftIdentity('member:thread:1')).toBe(id);
  discardIdentity('member:thread:1');
  expect(draftIdentity('member:thread:1')).not.toBe(id);
});

it('keeps an unconfirmed draft across a browser restart without saving the text', async () => {
  const slot = 'restored:thread:a';
  const id = draftIdentity(slot);
  const entry = await pendingSend([id, 'private message']);
  entry.write('retry-id');
  expect(JSON.stringify(localStorage)).not.toContain('private message');
  sessionStorage.clear();
  vi.resetModules();
  const restored = await import('./pending-send');
  expect(restored.draftIdentity(slot)).toBe(id);
  expect((await restored.pendingSend([id, 'private message'])).read()).toBe('retry-id');
  restored.forgetPendingSends();
  expect((await restored.pendingSend([id, 'private message'])).read()).toBeFalsy();
});
