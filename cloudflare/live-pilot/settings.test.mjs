// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { pilotSettings } from './settings.mjs';

const live = /https:\/\/[a-z]{20}\.supabase\.co/.exec(readFileSync('netlify.toml', 'utf8'))?.[0];
const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({
  format: 'jwk',
});
const member = `m_${'a'.repeat(64)}`;
const good = {
  LIVE_ANALYTICS_ENABLED: '1',
  LIVE_POSTHOG_TOKEN: `phc_${'k'.repeat(40)}`,
  LIVE_MEMBER_SECRET: 'c'.repeat(64),
  LIVE_JWKS: JSON.stringify({ keys: [key] }),
  VITE_SUPABASE_URL: live,
};

it('turns the live pilot on only with every setting right, and otherwise overwrites them all', () => {
  const on = pilotSettings({ ...good, LIVE_RECORDERS: member });
  expect(on.problems).toEqual([]);
  expect(on.enabled).toBe(true);
  // Recording is off, so its list is not sent either.
  expect(on.secrets).toMatchObject({ LIVE_REPLAY: 'disabled', LIVE_RECORDERS: 'disabled' });
  expect(
    pilotSettings({ ...good, LIVE_REPLAY: '1', LIVE_RECORDERS: member }).secrets.LIVE_RECORDERS,
  ).toBe(member);
  for (const wrong of [
    { LIVE_ANALYTICS_ENABLED: undefined },
    { LIVE_ANALYTICS_ENABLED: 'true' },
    { LIVE_POSTHOG_TOKEN: 'phx_personal' },
    { LIVE_MEMBER_SECRET: '' },
    { LIVE_JWKS: JSON.stringify({ keys: [{ ...key, x: 'invalid' }] }) },
    { LIVE_JWKS: JSON.stringify({ keys: [{ ...key, use: 'enc' }] }) },
    { LIVE_JWKS: JSON.stringify({ keys: [{ ...key, d: 'private' }] }) },
    { LIVE_JWKS: JSON.stringify({ keys: [{ kty: 'oct', k: 'shared' }] }) },
    { VITE_SUPABASE_URL: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co' },
    { TEST_SUPABASE_REF: 'aaaaaaaaaaaaaaaaaaaa' },
    { LIVE_REPLAY: '1' },
    { LIVE_REPLAY: '1', LIVE_RECORDERS: `${member},everybody` },
  ]) {
    const { enabled, secrets } = pilotSettings({ ...good, ...wrong });
    expect(enabled, JSON.stringify(wrong)).toBe(false);
    expect(new Set(Object.values(secrets))).toEqual(new Set(['disabled']));
  }
});

// The three lists are written out in wrangler.toml, which has no way to share one.
it('leaves the live site as it is while off, and adds only the pilot’s addresses while on', () => {
  const toml = readFileSync('cloudflare/wrangler.toml', 'utf8');
  const [off = '', live = ''] = toml.replaceAll(/^#.*$/gm, '').split(/^\[env\.[a-z-]+\]$/m);
  const paths = (part) =>
    /run_worker_first = \[([^\]]*)\]/.exec(part)?.[1]?.match(/"[^"]+"/g) ?? [];
  expect(off).not.toMatch(/analytics|services|durable_objects|migrations/);
  expect(live).not.toMatch(/durable_objects|migrations/);
  expect(paths(off).length).toBeGreaterThan(5);
  expect(paths(live).filter((path) => path !== '"/analytics/*"')).toEqual(paths(off));
});
