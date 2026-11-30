import { beforeEach, describe, expect, it, vi } from 'vitest';

// Every call on the client, auth or not, so a write to the texts' consent
// (sms_opt_in, sms_consents) would show here.
const calls = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/supabase', () => {
  const record =
    (prefix: string) =>
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(`${prefix}${name}:${JSON.stringify(args)}`);
      return Promise.resolve({ data: null, error: null });
    };
  return {
    getSupabase: () => ({
      auth: new Proxy({}, { get: (_t, fn: string) => record('auth.')(fn) }),
      rpc: (...args: unknown[]) => record('rpc')('')(...args),
      from: (...args: unknown[]) => record('from')('')(...args),
    }),
  };
});

vi.mock('@/lib/invite-token', () => ({ heldInviteToken: () => 'the-token' }));
vi.mock('@/lib/qr-codes', () => ({ heldQrCode: () => null }));

const { addSignInPhone, confirmSignInPhone, sendSignInCode, verifySignInCode } = await import(
  '@/lib/phone-sign-in'
);

beforeEach(() => {
  calls.length = 0;
});

describe('signing in by text', () => {
  // The owner, 2026-11-30: a number used to sign in is not a yes to texts.
  it('never records consent to texts, joining or adding a number on Me', async () => {
    await sendSignInCode('(415) 555-0101');
    await verifySignInCode('(415) 555-0101', '123456');
    await addSignInPhone('415-555-0101');
    await confirmSignInPhone('415-555-0101', '123456');

    expect(calls.map((c) => c.split(':')[0])).toEqual([
      'auth.signInWithOtp',
      'auth.verifyOtp',
      'auth.updateUser',
      'auth.verifyOtp',
    ]);
    expect(calls.join('\n')).not.toMatch(/sms_opt_in|sms_consent/);
    // The invite link's token goes with the sign-up, for the hook to admit it.
    expect(calls[0]).toContain('"phone":"+14155550101"');
    expect(calls[0]).toContain('"data":{"invite_token":"the-token"}');
  });
});
