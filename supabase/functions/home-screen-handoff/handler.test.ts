// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { type Deps, handOff } from './handler.ts';

const CODE = 'a'.repeat(43);

function deps(overrides: Partial<Deps> = {}): Deps {
  return {
    redeem: vi.fn(() => Promise.resolve('dana@example.com')),
    redeemPairing: vi.fn(() => Promise.resolve('dana@example.com')),
    redeemWithSecret: vi.fn(() => Promise.resolve('dana@example.com')),
    signInHash: vi.fn(() => Promise.resolve('the-hash')),
    nameToken: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  };
}

describe('home-screen-handoff', () => {
  it('trades a live code for a one-time sign-in hash', async () => {
    const d = deps();
    expect(await handOff({ code: CODE }, d)).toEqual({
      status: 200,
      body: { token_hash: 'the-hash' },
    });
    expect(d.redeem).toHaveBeenCalledWith(CODE);
    expect(d.signInHash).toHaveBeenCalledWith('dana@example.com');
  });

  // 20261115110000: a code /app-sign-in bound to the app's secret.
  it('passes the iPhone app’s secret along with its code, and a malformed one not at all', async () => {
    const d = deps();
    await handOff({ code: CODE, verifier: 'v'.repeat(43) }, d);
    expect(d.redeemWithSecret).toHaveBeenCalledWith(CODE, 'v'.repeat(43));
    expect(d.redeem).not.toHaveBeenCalled();
    const plain = deps();
    await handOff({ code: CODE, verifier: 'short' }, plain);
    expect(plain.redeem).toHaveBeenCalledWith(CODE);
    expect(plain.redeemWithSecret).not.toHaveBeenCalled();
  });

  it('answers a malformed code without touching the database', async () => {
    for (const payload of [null, {}, { code: 42 }, { code: 'short' }, { code: `${CODE}!` }]) {
      const d = deps();
      expect((await handOff(payload, d)).status).toBe(404);
      expect(d.redeem).not.toHaveBeenCalled();
    }
  });

  it('answers an unknown, used or expired code the same, and makes no sign-in', async () => {
    const d = deps({ redeem: vi.fn(() => Promise.resolve(null)) });
    const reply = await handOff({ code: CODE }, d);
    expect(reply.status).toBe(404);
    expect((await handOff({ code: 'short' }, deps())).body).toEqual(reply.body);
    expect(d.signInHash).not.toHaveBeenCalled();
  });

  it('says so when Auth will not make the sign-in', async () => {
    const d = deps({ signInHash: vi.fn(() => Promise.resolve(null)) });
    expect((await handOff({ code: CODE }, d)).status).toBe(502);
  });

  // 20261225050000: a token the database was not told about would read as the
  // emailed link opened.
  it('hands out no token the database did not take as this hand-off’s', async () => {
    const named = deps();
    await handOff({ pairing: CODE }, named);
    expect(named.nameToken).toHaveBeenCalledWith(CODE, 'the-hash');
    for (const nameToken of [
      () => Promise.resolve(false),
      () => Promise.reject(new Error('no answer')),
    ]) {
      const reply = await handOff({ code: CODE }, deps({ nameToken }));
      expect(reply.status).toBe(502);
      expect(JSON.stringify(reply.body)).not.toContain('the-hash');
    }
  });

  it('trades a filled pairing for a sign-in, through the pairing redeem only', async () => {
    const d = deps();
    expect(await handOff({ pairing: CODE }, d)).toEqual({
      status: 200,
      body: { token_hash: 'the-hash' },
    });
    expect(d.redeemPairing).toHaveBeenCalledWith(CODE);
    expect(d.redeem).not.toHaveBeenCalled();
  });

  it('answers a pairing not filled yet like any other refusal', async () => {
    const d = deps({ redeemPairing: vi.fn(() => Promise.resolve(null)) });
    const reply = await handOff({ pairing: CODE }, d);
    expect(reply).toEqual(await handOff({ code: 'short' }, deps()));
    expect(d.signInHash).not.toHaveBeenCalled();
  });

  it('answers a malformed pairing without touching the database', async () => {
    for (const pairing of [42, 'short', `${CODE}!`, 'f'.repeat(64)]) {
      const d = deps();
      expect((await handOff({ pairing }, d)).status).toBe(404);
      expect(d.redeemPairing).not.toHaveBeenCalled();
    }
  });
});
