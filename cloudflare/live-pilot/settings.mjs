/**
 * The live analytics pilot's settings, checked before anything is built or deployed. Off unless
 * LIVE_ANALYTICS_ENABLED is 1 and every one of them is right. Calls nothing.
 *
 *   node cloudflare/live-pilot/settings.mjs           # is it on? (enabled=1 for GitHub)
 *   node cloudflare/live-pilot/settings.mjs <file>    # and write the Worker's secrets there
 */
import { createPublicKey } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cloudflareHeaders } from '../../scripts/cloudflare-site-rules.mjs';

const NAMES = [
  'LIVE_ANALYTICS_ENABLED',
  'LIVE_REPLAY',
  'LIVE_RECORDERS',
  'LIVE_TESTERS',
  'LIVE_POSTHOG_TOKEN',
  'LIVE_MEMBER_SECRET',
  'LIVE_JWKS',
  'LIVE_SUPABASE_URL',
];
const MEMBERS = /^m_[a-f0-9]{64}(?:,m_[a-f0-9]{64})*$/;

/** The one project the header writer refuses as a test project is the live one. */
function isLiveProject(url = '') {
  const ref = /^https:\/\/([a-z]{20})\.supabase\.co$/.exec(url)?.[1];
  if (!ref) return false;
  try {
    cloudflareHeaders('', ref);
    return false;
  } catch {
    return true;
  }
}

/** Public ES256 keys and nothing else: a private one here would let its reader sign anybody in. */
function publicKeys(text) {
  try {
    const { keys } = JSON.parse(text);
    return (
      Array.isArray(keys) &&
      keys.length > 0 &&
      keys.every(
        (key) =>
          key.kty === 'EC' &&
          key.crv === 'P-256' &&
          !('d' in key) &&
          (key.alg === undefined || key.alg === 'ES256') &&
          (key.use === undefined || key.use === 'sig') &&
          (key.key_ops === undefined ||
            (Array.isArray(key.key_ops) && key.key_ops.includes('verify'))) &&
          createPublicKey({ key, format: 'jwk' }).asymmetricKeyType === 'ec',
      )
    );
  } catch {
    return false;
  }
}

/** What is wrong never says a value: it goes in a public log. */
export function pilotSettings(env) {
  const problems = [];
  if (env.LIVE_ANALYTICS_ENABLED === '1') {
    if (env.TEST_SUPABASE_REF) problems.push('TEST_SUPABASE_REF is set');
    if (!isLiveProject(env.VITE_SUPABASE_URL))
      problems.push('VITE_SUPABASE_URL is not the live project');
    if (!/^phc_[A-Za-z0-9]{20,}$/.test(env.LIVE_POSTHOG_TOKEN ?? ''))
      problems.push('LIVE_POSTHOG_TOKEN is not a project token');
    if (!/^[a-f0-9]{64}$/.test(env.LIVE_MEMBER_SECRET ?? ''))
      problems.push('LIVE_MEMBER_SECRET is not 64 hex digits');
    if (!publicKeys(env.LIVE_JWKS)) problems.push('LIVE_JWKS is not public ES256 keys');
    if (env.LIVE_TESTERS && !MEMBERS.test(env.LIVE_TESTERS))
      problems.push('LIVE_TESTERS is not a list of coded IDs');
    if (env.LIVE_REPLAY === '1' && !MEMBERS.test(env.LIVE_RECORDERS ?? ''))
      problems.push('LIVE_REPLAY is on with no valid LIVE_RECORDERS');
  }
  const enabled = env.LIVE_ANALYTICS_ENABLED === '1' && problems.length === 0;
  const values = { ...env, LIVE_SUPABASE_URL: env.VITE_SUPABASE_URL };
  if (env.LIVE_REPLAY !== '1') values.LIVE_RECORDERS = '';
  const secrets = Object.fromEntries(
    NAMES.map((name) => [name, (enabled && values[name]) || 'disabled']),
  );
  return { enabled, problems, secrets };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { enabled, problems, secrets } = pilotSettings(process.env);
  for (const problem of problems) console.log(`::warning::Live analytics stays off: ${problem}.`);
  console.log(`Live analytics is ${enabled ? 'on' : 'off'}.`);
  if (enabled && process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, 'enabled=1\n');
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(secrets), { mode: 0o600 });
}
