import { afterEach, expect, it, vi } from 'vitest';
import { verifyAddressCode, verifyResetCode } from './email-verification';

const auth = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn(), verifyOtp: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({ auth }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const pending = 'new@example.com';
const current = 'current@example.com';
const user = { id: 'one', email: current, email_confirmed_at: 'confirmed', new_email: pending };

it('uses the selected inbox and waits for both approvals without installing a session', async () => {
  const post = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ msg: 'One approved' }))
    .mockResolvedValueOnce(Response.json({ user: { id: 'one' } }));
  vi.stubGlobal('fetch', post);
  auth.getUser.mockResolvedValue({ data: { user } });
  expect(await verifyAddressCode(pending, 'current', '012345')).toBe('other');
  auth.getUser
    .mockResolvedValueOnce({ data: { user } })
    .mockResolvedValueOnce({ data: { user: { ...user, email: pending, new_email: null } } });
  expect(await verifyAddressCode(pending, 'new', '123456')).toBe('done');
  expect(post).toHaveBeenNthCalledWith(
    1,
    expect.any(String),
    expect.objectContaining({
      body: JSON.stringify({ email: current, token: '012345', type: 'email_change' }),
    }),
  );
  expect(post).toHaveBeenNthCalledWith(
    2,
    expect.any(String),
    expect.objectContaining({
      body: JSON.stringify({ email: pending, token: '123456', type: 'email_change' }),
    }),
  );
  expect(auth.verifyOtp).not.toHaveBeenCalled();
});
it('does not spend a code for a stale address or accept another account', async () => {
  const post = vi.fn().mockResolvedValue(Response.json({ user: { id: 'two' } }));
  vi.stubGlobal('fetch', post);
  auth.getUser.mockResolvedValue({ data: { user } });
  expect(await verifyAddressCode('old@example.com', 'new', '123456')).toBe('changed');
  expect(post).not.toHaveBeenCalled();
  expect(await verifyAddressCode(pending, 'new', '123456')).toBe('changed');
});
it('requires a recovery session and refuses to switch signed-in accounts', async () => {
  auth.getSession
    .mockResolvedValueOnce({ data: { session: { user } } })
    .mockResolvedValue({ data: { session: null } });
  expect(await verifyResetCode(pending, '123456')).toBe('changed');
  expect(auth.verifyOtp).not.toHaveBeenCalled();
  auth.verifyOtp
    .mockResolvedValueOnce({ data: { session: null } })
    .mockResolvedValueOnce({ data: { session: { user }, user } });
  expect(await verifyResetCode(current, '123456')).toBe('invalid');
  expect(await verifyResetCode(current, '012345')).toBe('done');
  expect(auth.verifyOtp).toHaveBeenLastCalledWith({
    email: current,
    type: 'recovery',
    token: '012345',
  });
});
