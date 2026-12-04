/**
 * Where the fix for a piece of app feedback is, and what its thread is told (the owner,
 * 2026-12-03: resolving feedback "should update the thread in the app with details as to when
 * the fix is available on web and when in the app store").
 *
 * The website has a change once it is on main: every push to main deploys it. The iPhone app
 * carries its own copy of the screens (capacitor.config.ts, webDir), so a change to those waits
 * for an App Store version built after it; a change only to the database or the edge functions
 * reaches the app with the website.
 *
 * Used by Admin › App feedback when resolving, and by the scheduled job that posts again once
 * the fix is out (scripts/feedback-fix-updates.mjs), so both say the same. Plain TypeScript with
 * nothing to compile away, so Node runs it as it is.
 */
import type { Change, ChangeLogData } from './change-log';

/** The change log's releases and what is staged: named here, as tests' older copy of the
 * change log has no staged list. */
export type FixLog = Pick<ChangeLogData, 'releases'> & { staged?: Change[] };

/** What the iPhone app is built from: a change to any of it waits for an App Store version. */
const IN_THE_APP = [
  /^src\//,
  /^ios\//,
  /^public\//,
  /^index\.html$/,
  /^capacitor\.config\./,
  /^vite\.config\./,
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
];

/** Whether these changed files reach the iPhone app only in a new App Store version. */
export function inTheApp(files: readonly string[]): boolean {
  return files.some(
    (file) => !/\.(test|spec)\.[a-z]+$/.test(file) && IN_THE_APP.some((re) => re.test(file)),
  );
}

/** Whether `version` is `than` or newer, comparing 1.2.10 as numbers. */
export function versionAtLeast(version: string, than: string): boolean {
  const parse = (v: string) => v.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(version);
  const b = parse(than);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

/** On the website: out, in tonight's release (staged), or only on the test site so far. */
export type Web = 'live' | 'staged' | 'tests';

/** In the iPhone app. */
export type App =
  /** Nothing of the app's own copy changed: it has the fix when the website does. */
  | { kind: 'with-web' }
  /** In a version that is in the App Store. */
  | { kind: 'in-store'; version: string }
  /** In a version built and not in the App Store yet. */
  | { kind: 'built'; version: string }
  /** No version has it yet. */
  | { kind: 'next' };

export interface Fix {
  key: string;
  /** The change log's plain title: its entry's, else its commit's first line. */
  title: string;
  web: Web;
  app: App;
}

/**
 * Where a change of the change log is now. `waiting` is what is on tests (the change log's own
 * list, or the test site's fresher one); `store` is the App Store's version, null if unknown.
 * Null when the change is in none of the lists.
 */
export function fixOf(
  log: FixLog,
  waiting: readonly Change[],
  key: string,
  store: string | null,
): Fix | null {
  // Newest first: each release newest first, as the change log has them.
  const onMain = (log.releases ?? []).flatMap((release) => release.changes);
  const index = onMain.findIndex((change) => change.key === key);
  const change = onMain[index];
  if (change) {
    return { key, title: titleOf(change), web: 'live', app: appOf(change, onMain, index, store) };
  }
  const staged = (log.staged ?? []).find((change) => change.key === key);
  if (staged) return { key, title: titleOf(staged), web: 'staged', app: notBuilt(staged) };
  const tests = waiting.find((change) => change.key === key);
  if (tests) return { key, title: titleOf(tests), web: 'tests', app: notBuilt(tests) };
  return null;
}

function titleOf(change: Change): string {
  return change.entry?.title ?? change.title;
}

/** Not on main, so in no version yet. A change says whether it is in the app's copy; one from
 * before it said is taken to be. */
function notBuilt(change: Change): App {
  return change.app === false ? { kind: 'with-web' } : { kind: 'next' };
}

/**
 * A change on main is in the first version built at it or after it: the nearest change from it
 * towards the newest that carries a version mark (ios: "has this and everything before it").
 */
function appOf(
  change: Change,
  onMain: readonly Change[],
  index: number,
  store: string | null,
): App {
  if (change.app === false) return { kind: 'with-web' };
  for (let i = index; i >= 0; i--) {
    const version = onMain[i]?.ios;
    if (version) {
      return store !== null && versionAtLeast(store, version)
        ? { kind: 'in-store', version }
        : { kind: 'built', version };
    }
  }
  return { kind: 'next' };
}

/** What the reply that resolves it has said, for the scheduled job to say only what is new. */
export function told(fix: Fix | null): {
  web: boolean;
  app: boolean;
  version: string | null;
} {
  if (!fix) return { web: true, app: true, version: null };
  const web = fix.web === 'live';
  const app = fix.app.kind === 'in-store' || (fix.app.kind === 'with-web' && web);
  const version = fix.app.kind === 'in-store' || fix.app.kind === 'built' ? fix.app.version : null;
  return { web, app, version };
}

/** The reply that resolves it, for the administrator to change before it is posted. */
export function resolvedReply(fix: Fix | null): string {
  if (!fix) return 'Thanks for telling us. This is sorted now, and there is nothing to update.';
  const web =
    fix.web === 'live'
      ? 'On the website: out now.'
      : fix.web === 'staged'
        ? 'On the website: in tonight’s update.'
        : 'On the website: in an upcoming update.';
  const app =
    fix.app.kind === 'with-web'
      ? fix.web === 'live'
        ? 'In the iPhone app: out now, with nothing to update.'
        : 'In the iPhone app: at the same time as the website, with nothing to update.'
      : fix.app.kind === 'in-store'
        ? `In the iPhone app: out now, from version ${fix.app.version} on. Update the app if it has not updated itself.`
        : fix.app.kind === 'built'
          ? `In the iPhone app: in version ${fix.app.version}, as soon as Apple releases it.`
          : 'In the iPhone app: in the next App Store update.';
  const now = told(fix);
  const later = now.web && now.app ? '' : '\n\nWe’ll post here again when it’s out.';
  return `Thanks for telling us. We’ve fixed this.\n\n${web}\n${app}${later}`;
}

/**
 * What the scheduled job posts once more of the fix is out: the website, the App Store, or both
 * at once. `version` is the iPhone app's version that has it, when one is built.
 */
export function followUp({
  web,
  app,
  inApp,
  version,
}: {
  /** Newly on the website. */
  web: boolean;
  /** Newly in the iPhone app. */
  app: boolean;
  /** Whether the app needs a new version for it. */
  inApp: boolean;
  version: string | null;
}): string | null {
  if (web && app) {
    return inApp && version
      ? `Update: the fix is out now, on the website and in version ${version} of the iPhone app in the App Store.`
      : 'Update: the fix is out now, on the website and in the iPhone app, with nothing to update.';
  }
  if (web) {
    const when = version
      ? `in version ${version}, as soon as Apple releases it`
      : 'in its next App Store update';
    return `Update: the fix is out on the website now. The iPhone app gets it ${when}; we’ll post here when it’s out.`;
  }
  if (app && version) {
    return `Update: version ${version} of the iPhone app is in the App Store now, with the fix. Install it from the App Store if the app has not updated itself.`;
  }
  return null;
}
