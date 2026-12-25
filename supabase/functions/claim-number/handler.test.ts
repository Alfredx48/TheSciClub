// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { claimNumber, type Deps } from './handler.ts';

function deps(overrides: Partial<Deps> = {}) {
  const emails: string[] = [];
  const all: Deps = {
    maySend: () => Promise.resolve(true),
    sendCode: () => Promise.resolve(true),
    checkCode: () => Promise.resolve(true),
    claim: () => Promise.resolve({ memberId: 'm1', email: 'sam@example.com' }),
    signInToken: () => Promise.resolve('hash'),
    nameToken: () => Promise.resolve(true),
    sendEmail: (to, email) => {
      emails.push(`${to}: ${email.text}`);
      return Promise.resolve(true);
    },
    ...overrides,
  };
  return { all, emails };
}

// The owner, 2026-12-03: a number a member gave on their profile before
// numbers could sign in signs in to that account once its texted code is
// typed. Being a member's number is health information in this club, so it
// is said to nobody who has not typed the code.
describe('signing in by a number given before codes', () => {
  it('texts any number alike, and looks for no account before the code', async () => {
    const claim = vi.fn(() => Promise.resolve(null));
    const { all } = deps({ claim });
    expect(await claimNumber({ phone: '+1 (415) 555-0101' }, all)).toEqual({
      status: 200,
      body: { sent: true },
    });
    expect(claim).not.toHaveBeenCalled();
  });

  it('sends nothing past its limits', async () => {
    const sendCode = vi.fn(() => Promise.resolve(true));
    const { all } = deps({ maySend: () => Promise.resolve(false), sendCode });
    expect((await claimNumber({ phone: '14155550101' }, all)).status).toBe(429);
    expect(sendCode).not.toHaveBeenCalled();
  });

  it('claims nothing on a wrong code', async () => {
    const claim = vi.fn(() => Promise.resolve(null));
    const { all, emails } = deps({ checkCode: () => Promise.resolve(false), claim });
    expect((await claimNumber({ phone: '14155550101', code: '123456' }, all)).body).toEqual({
      wrong: true,
    });
    expect(claim).not.toHaveBeenCalled();
    expect(emails).toEqual([]);
  });

  it('signs in to the one account, and tells its address, without the whole number', async () => {
    const { all, emails } = deps();
    expect((await claimNumber({ phone: '14155550101', code: '123456' }, all)).body).toEqual({
      claimed: true,
      token: 'hash',
    });
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatch(/^sam@example\.com: /);
    expect(emails[0]).toContain('(415) •••-••01');
    expect(emails[0]).not.toContain('555');
  });

  // 20261225050000: as home-screen-handoff's.
  it('hands out no token the database did not take as this number’s, and still tells the address', async () => {
    for (const nameToken of [
      vi.fn(() => Promise.resolve(false)),
      vi.fn(() => Promise.reject(new Error('no answer'))),
    ]) {
      const { all, emails } = deps({ nameToken });
      expect((await claimNumber({ phone: '14155550101', code: '123456' }, all)).body).toEqual({
        claimed: true,
      });
      expect(nameToken).toHaveBeenCalledWith('14155550101', 'hash');
      expect(emails).toHaveLength(1);
    }
  });
});
