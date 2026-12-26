// Posts in an app feedback thread once its fix is out (the owner, 2026-12-03: resolving
// feedback "should update the thread in the app with details as to when the fix is available
// on web and when in the app store").
//
// Admin › App feedback posts, when it resolves one, what is out already (admin/app-feedback.tsx).
// This posts the rest when it happens: the website once the fix's change is on main (every push
// to main deploys it), and the iPhone app once a version built after it is in the App Store, or
// with the website when the change did not touch the app's own copy (admin/feedback-fix.ts).
// Each is said once: app_feedback_triage notes when (20261204130000).
//
// Run by .github/workflows/feedback-fixes.yml, from a full clone with tags. It needs
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and posts as the administrator who resolved it.
//   node scripts/feedback-fix-updates.mjs            post
//   node scripts/feedback-fix-updates.mjs --dry-run  say what it would post
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { followUp, inTheApp, versionAtLeast } from '../admin/feedback-fix.ts';

const STORE_LOOKUP_URL = 'https://itunes.apple.com/lookup?id=6825594961&country=us';
const dryRun = process.argv.includes('--dry-run');
const url = process.env.SUPABASE_URL ?? '';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.');
  process.exit(1);
}
const main = process.env.MAIN_REF ?? 'origin/main';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const changeKey = (subject) => createHash('sha1').update(subject).digest('hex').slice(0, 12);

const headers = { apikey: key, 'Content-Type': 'application/json' };
// A new secret key is not a JWT; the old service_role key is sent as one too.
if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`;

async function rest(path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { ...headers, ...init.headers },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  // return=minimal answers with nothing.
  return text ? JSON.parse(text) : null;
}

async function storeVersion() {
  try {
    const response = await fetch(STORE_LOOKUP_URL, { signal: AbortSignal.timeout(10_000) });
    const version = (await response.json())?.results?.[0]?.version;
    return typeof version === 'string' ? version : null;
  } catch {
    return null;
  }
}

/** The oldest iPhone app version built with this commit in it, or null. */
function firstVersionWith(hash) {
  const versions = git('tag', '--contains', hash, '--list', 'ios-v*')
    .split('\n')
    .map((tag) => tag.replace(/^ios-v/, ''))
    .filter((v) => /^\d+(\.\d+){1,2}$/.test(v));
  return versions.reduce((oldest, v) => (oldest && versionAtLeast(v, oldest) ? oldest : v), null);
}

const rows = await rest(
  'app_feedback_triage?select=topic_id,fix_key,resolved_by,web_told_at,app_told_at,app_version' +
    '&status=eq.resolved&fix_key=not.is.null&or=(web_told_at.is.null,app_told_at.is.null)',
);
if (rows.length === 0) {
  console.log('Nothing to tell.');
  process.exit(0);
}

// Main's commits by their change log key: a cherry-pick keeps its first line, so its key.
const onMain = new Map();
for (const line of git('log', '--no-merges', '--format=%H%x09%s', main).split('\n')) {
  const [hash, ...subject] = line.split('\t');
  const k = changeKey(subject.join('\t'));
  // The oldest wins: log is newest first.
  if (hash) onMain.set(k, hash);
}

// Ask Apple only for a pending app notice with a build to check. Cache failures
// too: undefined means we haven't asked yet, null means Apple couldn't tell us.
let store;
for (const row of rows) {
  const hash = onMain.get(row.fix_key);
  if (!hash) continue; // Not on main yet: not on the website, nor in any version.
  const inApp = inTheApp(git('show', '--name-only', '--format=', hash).split('\n').filter(Boolean));
  const version = inApp ? firstVersionWith(hash) : null;
  if (row.app_told_at === null && version !== null && store === undefined) {
    // STORE_VERSION stands in for Apple's answer, to try it on the test project.
    store = process.env.STORE_VERSION || (await storeVersion());
    console.log(`The App Store has ${store ?? 'an unknown version'}.`);
  }
  const appOut = !inApp || (version !== null && store != null && versionAtLeast(store, version));
  const web = row.web_told_at === null;
  const app = row.app_told_at === null && appOut;
  const body = followUp({ web, app, inApp, version });
  const versionNews = version !== null && version !== row.app_version;
  if (!body && !versionNews) continue;

  console.log(`${row.topic_id}: ${body ?? `version ${version}`}`);
  if (dryRun) continue;
  if (body) {
    if (!row.resolved_by) {
      console.log('  nobody to post as: the administrator who resolved it has left');
    } else {
      await rest('chat_posts', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ topic_id: row.topic_id, author_id: row.resolved_by, body }),
      });
    }
  }
  const now = new Date().toISOString();
  await rest(`app_feedback_triage?topic_id=eq.${row.topic_id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      ...(web ? { web_told_at: now } : {}),
      ...(app ? { app_told_at: now } : {}),
      ...(version ? { app_version: version } : {}),
    }),
  });
}
