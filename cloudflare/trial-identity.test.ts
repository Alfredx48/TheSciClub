// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import { authorizedTrialId, trialIdentity } from './trial-identity';

it('recognizes a member on two devices without calling the database or forwarding account data', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://fixture.supabase.co';
  const settings = {
    VITE_SUPABASE_URL: issuer,
    TRIAL_TEST_JWKS: JSON.stringify({ keys: [await exportJWK(publicKey)] }),
    TRIAL_MEMBER_SECRET: 'b'.repeat(64),
  };
  const member = crypto.randomUUID();
  async function sign(subject: string, origin = issuer, expiry = '1h') {
    const jwt = await new SignJWT({ session_id: crypto.randomUUID(), role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256' })
      .setSubject(subject)
      .setIssuer(`${origin}/auth/v1`)
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime(expiry)
      .sign(privateKey);
    return `Bearer ${jwt}`;
  }
  const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network permitted'));
  try {
    const id = await trialIdentity(await sign(member), settings);
    expect(id?.id).toMatch(/^m_[a-f0-9]{64}$/);
    if (!id) throw new Error('No analytics proof');
    expect(Object.keys(id)).toEqual(['id', 'proof']);
    expect(await authorizedTrialId(id.id, id.proof, settings)).toBe(true);
    expect(await authorizedTrialId(id.id, null, settings)).toBe(false);
    expect(await authorizedTrialId(id.id, await sign(member), settings)).toBe(false);
    expect(await authorizedTrialId(`m_${'c'.repeat(64)}`, id.proof, settings)).toBe(false);
    expect(await authorizedTrialId(crypto.randomUUID(), id.proof, settings)).toBe(false);
    expect((await trialIdentity(await sign(member), settings))?.id).toBe(id.id);
    expect((await trialIdentity(await sign(crypto.randomUUID()), settings))?.id).not.toBe(id.id);
    expect(
      await trialIdentity(await sign(member, 'https://other.supabase.co'), settings),
    ).toBeNull();
    expect(await trialIdentity(await sign(member, issuer, '-1h'), settings)).toBeNull();
    expect(
      await trialIdentity(await sign(member), { ...settings, TRIAL_TEST_JWKS: '{}' }),
    ).toBeNull();
    expect(net).not.toHaveBeenCalled();
  } finally {
    net.mockRestore();
  }
});
