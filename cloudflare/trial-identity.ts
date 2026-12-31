import { createLocalJWKSet, type JSONWebKeySet, jwtVerify, SignJWT } from 'jose';
import type { TrialIdentity } from '../src/lib/trial-contract.ts';

export interface IdentitySettings {
  VITE_SUPABASE_URL?: string;
  TRIAL_TEST_JWKS?: string;
  TRIAL_MEMBER_SECRET?: string;
  /** Who signs the proof: the live pilot's is never good on the test site, nor the reverse. */
  PROOF_ISSUER?: string;
}
const testsIssuer = 'club-test-analytics';

interface VerifiedMember {
  id: TrialIdentity['id'];
  /** When the member's own token ends, in seconds. */
  exp: number;
}

// Checks a token already issued by the project and returns only a coded label
// for its member. Never send the token upstream.
export async function verifiedMember(
  authorization: string | null,
  settings: IdentitySettings,
): Promise<VerifiedMember | null> {
  const {
    TRIAL_TEST_JWKS: keys,
    TRIAL_MEMBER_SECRET: secret,
    VITE_SUPABASE_URL: issuer,
  } = settings;
  if (
    !keys ||
    !secret ||
    !/^[a-f0-9]{64}$/.test(secret) ||
    !issuer ||
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(issuer) ||
    !authorization?.startsWith('Bearer ') ||
    authorization.length > 8192
  )
    return null;
  try {
    const jwks = JSON.parse(keys) as JSONWebKeySet;
    if (
      !Array.isArray(jwks.keys) ||
      !jwks.keys.length ||
      !jwks.keys.every((k) => k.kty === 'EC' && k.crv === 'P-256' && !('d' in k))
    )
      return null;
    const { payload } = await jwtVerify(authorization.slice(7), createLocalJWKSet(jwks), {
      algorithms: ['ES256'],
      issuer: `${issuer}/auth/v1`,
      audience: 'authenticated',
      requiredClaims: ['iat', 'exp', 'session_id', 'sub'],
    });
    if (
      payload.role !== 'authenticated' ||
      typeof payload.exp !== 'number' ||
      payload.is_anonymous === true ||
      typeof payload.session_id !== 'string' ||
      !payload.session_id ||
      !payload.sub ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(payload.sub)
    )
      return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const digest = await crypto.subtle.sign(
      'HMAC',
      key,
      enc.encode(`trial-v1/${issuer}/${payload.sub}`),
    );
    const id: VerifiedMember['id'] = `m_${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    return { id, exp: payload.exp };
  } catch {
    // Invalid, expired or rotated signing key. Never refresh a session for analytics.
    return null;
  }
}

/** `consent` ties the proof to one grant (trial-consent.ts), where the site keeps those. */
export async function memberProof(
  { id, exp }: VerifiedMember,
  settings: IdentitySettings,
  consent?: number,
): Promise<TrialIdentity> {
  const proof = await new SignJWT(consent === undefined ? {} : { consent })
    .setProtectedHeader({ alg: 'HS256', typ: 'trial+jwt' })
    .setIssuer(settings.PROOF_ISSUER ?? testsIssuer)
    .setAudience('trial-ingestion')
    .setSubject(id)
    .setIssuedAt()
    .setExpirationTime(Math.min(exp, Math.floor(Date.now() / 1000) + 3600))
    .sign(new TextEncoder().encode(settings.TRIAL_MEMBER_SECRET));
  return { id, proof };
}

// This cannot grant access to the club. It only labels a member's visits.
export async function trialIdentity(
  authorization: string | null,
  settings: IdentitySettings,
): Promise<TrialIdentity | null> {
  const member = await verifiedMember(authorization, settings);
  return member && memberProof(member, settings);
}

// The analytics label is visible to report readers. A label alone must not
// authorize attributing another visit to that member. Never forward proof.
export async function authorizedTrialId(
  id: string,
  proof: string | null,
  settings: IdentitySettings,
): Promise<boolean> {
  // The JSON validator already checked the UUID format.
  if (!id.startsWith('m_')) return proof === null;
  const secret = settings.TRIAL_MEMBER_SECRET;
  if (!proof || proof.length > 1024 || !secret || !/^[a-f0-9]{64}$/.test(secret)) return false;
  try {
    await jwtVerify(proof, new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
      typ: 'trial+jwt',
      issuer: settings.PROOF_ISSUER ?? testsIssuer,
      audience: 'trial-ingestion',
      subject: id,
      requiredClaims: ['iat', 'exp', 'sub'],
      maxTokenAge: 3600,
    });
    return true;
  } catch {
    return false;
  }
}
