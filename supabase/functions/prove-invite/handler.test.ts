import { describe, expect, it, vi } from 'vitest';
import { type Deps, proveInvite, SLOWEST_SEND_MS, sha256Hex } from './handler.ts';

function deps(overrides: Partial<Deps> = {}) {
  const sent: string[] = [];
  const waits: number[] = [];
  const all: Deps = {
    callerId: () => Promise.resolve('account'),
    start: () => Promise.resolve(true),
    finish: () => Promise.resolve(true),
    startForNumber: () => Promise.resolve(true),
    finishForNumber: () => Promise.resolve(true),
    sendEmail: (to, email) => {
      sent.push(`${to}: ${email.text}`);
      return Promise.resolve(true);
    },
    newCode: () => '012345',
    now: () => 0,
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { all, sent, waits };
}

describe('asking for a code', () => {
  it('needs a session', async () => {
    const { all, sent } = deps({ callerId: () => Promise.resolve(null) });
    const reply = await proveInvite(null, { email: 'a@b.co' }, all);
    expect(reply.status).toBe(401);
    expect(sent).toEqual([]);
  });

  it('emails the code, and keeps only a hash salted with the account', async () => {
    const start = vi.fn(() => Promise.resolve(true));
    const { all, sent } = deps({ start });
    const reply = await proveInvite('Bearer jwt', { email: ' a@b.co ' }, all);
    expect(reply).toEqual({ status: 200, body: { sent: true } });
    expect(sent[0]).toContain('a@b.co: ');
    expect(sent[0]).toContain('012345');
    expect(start).toHaveBeenCalledWith('account', 'a@b.co', await sha256Hex('account:012345'));
  });

  it('answers alike, in the same time, when the address is not on the list', async () => {
    const listed = deps();
    const unlisted = deps({ start: () => Promise.resolve(false) });
    const a = await proveInvite('Bearer jwt', { email: 'a@b.co' }, listed.all);
    const b = await proveInvite('Bearer jwt', { email: 'a@b.co' }, unlisted.all);
    expect(b).toEqual(a);
    expect(unlisted.sent).toEqual([]);
    expect(unlisted.waits).toEqual([SLOWEST_SEND_MS]);
    expect(listed.waits).toEqual([SLOWEST_SEND_MS]);
  });

  it('takes off the wait what the work took', async () => {
    let at = 0;
    const { all, waits } = deps({
      now: () => at,
      sendEmail: () => {
        at = 1_500;
        return Promise.resolve(true);
      },
    });
    await proveInvite('Bearer jwt', { email: 'a@b.co' }, all);
    expect(waits).toEqual([SLOWEST_SEND_MS - 1_500]);
  });

  it('answers alike when the email did not go', async () => {
    const { all } = deps({ sendEmail: () => Promise.resolve(false) });
    const reply = await proveInvite('Bearer jwt', { email: 'a@b.co' }, all);
    expect(reply).toEqual({ status: 200, body: { sent: true } });
  });

  it('refuses what is not an address or a code', async () => {
    const { all } = deps();
    expect((await proveInvite('Bearer jwt', { email: 'nope' }, all)).status).toBe(400);
    expect((await proveInvite('Bearer jwt', { code: '12' }, all)).status).toBe(400);
    expect((await proveInvite('Bearer jwt', null, all)).status).toBe(400);
  });
});

describe('giving the code', () => {
  it('hashes it as it was kept, and says whether it was right', async () => {
    const finish = vi.fn(() => Promise.resolve(false));
    const { all } = deps({ finish });
    const reply = await proveInvite('Bearer jwt', { code: '012345' }, all);
    expect(reply).toEqual({ status: 200, body: { proved: false } });
    expect(finish).toHaveBeenCalledWith('account', await sha256Hex('account:012345'));
  });
});

describe('a number refused at sign-up (20261202233000)', () => {
  it('needs no session, and keeps only a hash salted with the number', async () => {
    const startForNumber = vi.fn(() => Promise.resolve(true));
    const callerId = vi.fn(() => Promise.resolve(null));
    const { all, sent } = deps({ startForNumber, callerId });
    const reply = await proveInvite(null, { phone: '(555) 010-2030', email: ' a@b.co ' }, all);
    expect(reply).toEqual({ status: 200, body: { sent: true } });
    expect(callerId).not.toHaveBeenCalled();
    expect(sent[0]).toContain('012345');
    expect(sent[0]).toContain('ending in 2030');
    expect(startForNumber).toHaveBeenCalledWith(
      '15550102030',
      'a@b.co',
      await sha256Hex('number:15550102030:012345'),
    );
  });

  it('answers alike, in the same time, when the address has no invite', async () => {
    const listed = deps();
    const unlisted = deps({ startForNumber: () => Promise.resolve(false) });
    const body = { phone: '5550102030', email: 'a@b.co' };
    expect(await proveInvite(null, body, unlisted.all)).toEqual(
      await proveInvite(null, body, listed.all),
    );
    expect(unlisted.sent).toEqual([]);
    expect(unlisted.waits).toEqual([SLOWEST_SEND_MS]);
  });

  it('puts the number on the invite only through the code it was sent', async () => {
    const finishForNumber = vi.fn((_n: string, hash: string) =>
      sha256Hex('number:15550102030:012345').then((right) => right === hash),
    );
    const { all } = deps({ finishForNumber });
    const right = await proveInvite(null, { phone: '5550102030', code: '012345' }, all);
    const wrong = await proveInvite(null, { phone: '5550102030', code: '999999' }, all);
    expect(right.body).toEqual({ proved: true });
    expect(wrong.body).toEqual({ proved: false });
  });

  it('takes only a US number', async () => {
    const { all, sent } = deps();
    const reply = await proveInvite(null, { phone: '+44 20 7946 0958', email: 'a@b.co' }, all);
    expect(reply.status).toBe(400);
    expect(sent).toEqual([]);
  });
});
