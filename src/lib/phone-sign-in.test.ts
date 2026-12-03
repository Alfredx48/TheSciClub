import { beforeEach, describe, expect, it, vi } from 'vitest';

// Every call on the client, auth or not, so a write to the texts' consent
// (sms_opt_in, sms_consents) would show here.
const calls = vi.hoisted(() => [] as string[]);
const failWith = vi.hoisted(() => ({
  error: null as null | { status: number; code: string; message: string },
}));
// What claim-number answers, in turn.
const answers = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock('@/lib/supabase', () => {
  const record =
    (prefix: string) =>
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(`${prefix}${name}:${JSON.stringify(args)}`);
      return Promise.resolve({ data: null, error: failWith.error });
    };
  return {
    getSupabase: () => ({
      auth: new Proxy({}, { get: (_t, fn: string) => record('auth.')(fn) }),
      rpc: (...args: unknown[]) => record('rpc')('')(...args),
      from: (...args: unknown[]) => record('from')('')(...args),
      functions: {
        invoke: (...args: unknown[]) => {
          calls.push(`functions.invoke:${JSON.stringify(args)}`);
          return Promise.resolve({ data: answers.shift() ?? null, error: null });
        },
      },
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
  failWith.error = null;
  answers.length = 0;
});

describe('signing in by text', () => {
  // The owner, 2026-11-30: a number used to sign in is not a yes to texts.
  it('never records consent to texts, joining or adding a number on Me', async () => {
    await sendSignInCode('(415) 555-0101', 'join');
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

  // The owner, 2026-11-30: a member whose number is not linked yet, texting it
  // on Welcome back, got a second, empty account. Only Join makes one.
  // 2026-12-03: the code goes through claim-number instead, which signs in to
  // the one account that gave the number before numbers could sign in, and
  // says nothing about the number until its code is typed.
  it('makes no account from Welcome back: the code goes to claim-number', async () => {
    failWith.error = { status: 422, code: 'otp_disabled', message: 'Signups not allowed for otp' };
    answers.push({ sent: true });
    expect(await sendSignInCode('(415) 555-0101', 'signin')).toEqual({ ok: true });
    expect(calls[0]).toContain('"shouldCreateUser":false');
    expect(calls[0]).not.toContain('invite_token');
    expect(calls[1]).toBe('functions.invoke:["claim-number",{"body":{"phone":"14155550101"}}]');

    // No account takes it: told only now, and Auth is never asked.
    answers.push({ claimed: false });
    const nobody = await verifySignInCode('(415) 555-0101', '123456');
    expect(nobody.ok ? '' : nobody.error).toContain('add your number on Me → Account');
    expect(calls.some((c) => c.startsWith('auth.verifyOtp'))).toBe(false);

    // One account takes it: its one-time token signs in.
    answers.push({ sent: true }, { claimed: true, token: 'hash' });
    await sendSignInCode('(415) 555-0101', 'signin');
    failWith.error = null;
    expect(await verifySignInCode('(415) 555-0101', '123456')).toEqual({ ok: true });
    expect(calls.at(-1)).toBe('auth.verifyOtp:[{"token_hash":"hash","type":"email"}]');

    calls.length = 0;
    await sendSignInCode('(415) 555-0101', 'join');
    expect(calls[0]).toContain('"shouldCreateUser":true');
    expect(calls).toHaveLength(1);
  });
});
