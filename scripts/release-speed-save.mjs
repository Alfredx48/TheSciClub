/**
 * Sends a night's release speed results to the database, for Admin › Releases
 * (2026-12-20). Run by .github/workflows/release-speed.yml's save job, after
 * scripts/release-speed.mjs wrote release-speed/report.json.
 *
 *   VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… RELEASE_SPEED_RESULT_TOKEN=… \
 *     node scripts/release-speed-save.mjs [report.json]
 *
 * Only the middle of each screen's runs goes: no request lists. The database
 * checks the token against its vault (record_release_speed, 20261220230000).
 */

import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? 'release-speed/report.json';
const url = need('VITE_SUPABASE_URL');
const anonKey = need('VITE_SUPABASE_ANON_KEY');
const token = need('RELEASE_SPEED_RESULT_TOKEN');

function need(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}.`);
    process.exit(2);
  }
  return value;
}

const report = JSON.parse(readFileSync(file, 'utf8'));
const rounded = (value) => (typeof value === 'number' ? Math.round(value) : null);
const results = report.builds.flatMap((b) =>
  Object.entries(b.middles ?? {}).map(([screen, m]) => ({
    ref: b.ref,
    release: b.release ?? null,
    commit: b.commit,
    baseline: Boolean(b.baseline),
    screen,
    requests: rounded(m.requests),
    cpu_ms: rounded(m.cpu),
    script_kb: rounded(m.scriptKb),
    settled_ms: rounded(m.time),
  })),
);
if (results.length === 0) {
  console.error(`${file} has no results.`);
  process.exit(1);
}

const response = await fetch(`${url}/rest/v1/rpc/record_release_speed`, {
  method: 'POST',
  headers: {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ p_token: token, p_checked_at: report.at, p_results: results }),
  redirect: 'error',
  signal: AbortSignal.timeout(30_000),
});
if (!response.ok) {
  console.error(`The database refused the results: ${response.status} ${await response.text()}`);
  process.exit(1);
}
console.log(`Saved ${await response.text()} of ${results.length} results from ${report.at}.`);
