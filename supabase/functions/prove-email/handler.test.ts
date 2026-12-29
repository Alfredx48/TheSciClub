// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { type Deps, proveEmail, sha256Hex } from './handler.ts';

function deps(overrides: Partial<Deps> = {}) {
  const sent: string[] = [];
  const all: Deps = {
    callerId: () => Promise.resolve('account'),
    start: () => Promise.resolve('sam@example.com'),
    finish: () => Promise.resolve(true),
    sendEmail: (to, email) => {
      sent.push(`${to}: ${email.text}`);
      return Promise.resolve(true);
    },
    change: () => Promise.resolve('changed'),
    newCode: () => '012345',
    newToken: () => 'ab'.repeat(32),
    siteUrl: 'https://thesciclub.com',
    ...overrides,
  };
  return { all, sent };
}

describe('confirming your email from Me', () => {
  it('needs a session', async () => {
    const { all, sent } = deps({ callerId: () => Promise.resolve(null) });
    expect((await proveEmail(null, { send: true }, all)).status).toBe(401);
    expect(sent).toEqual([]);
  });

  it('emails a code to their own address, and keeps only a hash salted with the account', async () => {
    const start = vi.fn(() => Promise.resolve('sam@example.com'));
    const { all, sent } = deps({ start });
    expect(await proveEmail('Bearer jwt', { send: true, email: 'x@y.co' }, all)).toEqual({
      status: 200,
      body: { sent: true },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^sam@example\.com: /);
    expect(sent[0]).toContain('012345');
    expect(start).toHaveBeenCalledWith('account', await sha256Hex('account:012345'), false);
  });

  it('has no link in the code email', async () => {
    const { all, sent } = deps();
    await proveEmail('Bearer jwt', { send: true }, all);
    expect(sent[0]).not.toMatch(/https?:/);
  });

  it('sends nothing when the database says not to', async () => {
    const { all, sent } = deps({ start: () => Promise.resolve(null) });
    expect((await proveEmail('Bearer jwt', { send: true }, all)).body).toEqual({ sent: false });
    expect(sent).toEqual([]);
  });

  it('confirms with the code, checked by its hash', async () => {
    const finish = vi.fn(() => Promise.resolve(true));
    const { all } = deps({ finish });
    expect((await proveEmail('Bearer jwt', { code: ' 012345 ' }, all)).body).toEqual({
      proved: true,
    });
    expect(finish).toHaveBeenCalledWith('account', await sha256Hex('account:012345'));
  });

  it('refuses anything else', async () => {
    const { all } = deps();
    expect((await proveEmail('Bearer jwt', { code: '12' }, all)).status).toBe(400);
    expect((await proveEmail('Bearer jwt', null, all)).status).toBe(400);
  });
});

describe("confirming a new member's email with a link (the owner, 2026-12-08)", () => {
  const TOKEN = 'ab'.repeat(32);
  const PAGE = `https://thesciclub.com/auth/prove-email.html?account=account&token=${TOKEN}`;

  it('emails a link and This was not me, and keeps only a hash salted with the account', async () => {
    const start = vi.fn(() => Promise.resolve('sam@example.com'));
    const { all, sent } = deps({ start });
    expect(await proveEmail('Bearer jwt', { send: true, link: true }, all)).toEqual({
      status: 200,
      body: { sent: true },
    });
    expect(start).toHaveBeenCalledWith(
      'account',
      await sha256Hex(`account:${TOKEN}`),
      true,
      await sha256Hex('account:012345'),
    );
    expect(sent[0]).toContain(`Tap to confirm: ${PAGE}`);
    expect(sent[0]).toContain(`This was not me: ${PAGE}&answer=not-me`);
    expect(sent[0]).toContain('012345');
  });

  it('sends nothing when the database says not to', async () => {
    const { all, sent } = deps({ start: () => Promise.resolve(null) });
    expect((await proveEmail('Bearer jwt', { send: true, link: true }, all)).body).toEqual({
      sent: false,
    });
    expect(sent).toEqual([]);
  });

  it('changes the address, then sends the link to it', async () => {
    const change = vi.fn(() => Promise.resolve('changed'));
    const start = vi.fn(() => Promise.resolve('new@example.com'));
    const { all, sent } = deps({ change, start });
    expect((await proveEmail('Bearer jwt', { change: ' new@example.com ' }, all)).body).toEqual({
      changed: true,
      sent: true,
    });
    expect(change).toHaveBeenCalledWith('account', 'new@example.com');
    expect(sent[0]).toMatch(/^new@example\.com: /);
  });

  it('says why an address was not taken, and sends nothing', async () => {
    const { all, sent } = deps({ change: () => Promise.resolve('taken') });
    expect((await proveEmail('Bearer jwt', { change: 'x@example.com' }, all)).body).toEqual({
      changed: false,
      reason: 'taken',
    });
    expect(sent).toEqual([]);
  });

  it('needs a session to change it', async () => {
    const change = vi.fn(() => Promise.resolve('changed'));
    const { all } = deps({ callerId: () => Promise.resolve(null), change });
    expect((await proveEmail(null, { change: 'x@example.com' }, all)).status).toBe(401);
    expect(change).not.toHaveBeenCalled();
  });
});
