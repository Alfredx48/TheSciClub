// The admin site's change log (admin/change-log.tsx), written from the repository's own history
// like the release list (admin/releases.mjs). The owner, 2026-11-25: "keep better track of all
// the changes we make".
//
//   node admin/changes.mjs log dist-admin/changes.json dist-admin/change-shots
//     The whole log, in the admin site's build (vite.admin.config.ts): every release of the
//     last WEEKS weeks and what it brought, what is on tests and not on main, what is on
//     staging and not on main, each week's summary, and the entries' screenshots copied beside
//     it. A push to staging builds it again (site.yml), from main, for what is staged.
//   node admin/changes.mjs waiting dist/change-log/on-tests.json dist/change-log/shots
//     Only what is on tests and not on main, in the test site's build (site.yml), which runs on
//     every push to tests. The admin site is built only when main is pushed, so it asks the
//     test site for this (cloudflare/admin/worker.ts) to say what is waiting now.
//
// A release is a release-<build minute> tag (site.yml), so its time is when the app went out.
// Before the first tag (2026-11-22) pushes were not timed: those changes are listed under the
// Pacific day they were committed to main. A change is on main when a commit with the same
// first line is: a cherry-pick keeps its first line even where its conflicts were settled by
// hand, which a comparison of the patches calls a different change.
//
// Needs the whole history and both branches (a full fetch, as site.yml's checkouts are). The
// repository is public, so this is what anybody can read there.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  databaseCalls,
  entryCalls,
  pacificDay,
  parseEntry,
  parsePastPrompts,
  parseWeek,
  person,
  plainTitle,
  SURFACES,
  sizeOf,
  surfaceOf,
  testsAdded,
  weekOf,
} from './changes-lib.mjs';
import { inTheApp } from './feedback-fix.ts';

const WEEKS = 26;
const ENTRIES = 'admin/changes/entries/';
// Commits kept on tests on purpose, never for main: one first line per line (the owner, 2026-12-03).
const TESTS_ONLY = 'admin/changes/tests-only.txt';
// How far back a change has its database calls listed (callsOf): the estimates read 14 days.
const CALLS_DAYS = 14;
const here = path.dirname(import.meta.dirname);
const [mode = 'log', out = 'dist-admin/changes.json', shotsOut] = process.argv.slice(2);

const git = (...args) =>
  execFileSync('git', args, { cwd: here, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }).trim();
const has = (ref) => {
  try {
    git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
};
// In a build the branch checked out is HEAD and the other is the remote's.
const ref = (branch) =>
  [`origin/${branch}`, branch].find(has) ??
  (git('branch', '--show-current') === branch ? 'HEAD' : null);

const key = (subject) => createHash('sha1').update(subject).digest('hex').slice(0, 12);

/** The test files' paths, for the patch the tests are counted in (changes-lib.mjs, testsAdded). */
const TEST_PATHS = [
  ':(glob)**/*.test.*',
  ':(glob)**/*.spec.*',
  ':(glob)**/__tests__/**',
  'supabase/tests',
];

/**
 * The commits of a range, newest first, each with the files it changed, how many lines of each
 * it added and took out, and how many tests it added.
 */
function commits(range, ...more) {
  const text = git(
    'log',
    '--no-merges',
    '--no-renames',
    '--numstat',
    '--format=%x01%H%x09%an%x09%cI%x09%s',
    ...more,
    range,
  );
  // Only the test files' lines: a range's whole patch would be far bigger than needed.
  const tests = new Map();
  for (const block of git(
    'log',
    '--no-merges',
    '--no-renames',
    '-p',
    '-U0',
    '--format=%x01%H',
    ...more,
    range,
    '--',
    ...TEST_PATHS,
  ).split('\x01')) {
    const hash = block.slice(0, 40);
    if (/^[0-9a-f]{40}$/.test(hash)) tests.set(hash, testsAdded(block.slice(40)));
  }
  // The recent commits' app code, for their database calls (callsOf): one read for the range.
  const code = new Map();
  for (const block of git(
    'log',
    '--no-merges',
    '--no-renames',
    '-p',
    '-U0',
    `--since=${String(CALLS_DAYS + 1)} days ago`,
    '--format=%x01%H',
    ...more,
    range,
    '--',
    'src',
    'admin',
    // Magic words go in one pair of brackets: :(exclude,glob)**/*.test.*.
    ...TEST_PATHS.map((test) =>
      test.startsWith(':(') ? test.replace(':(', ':(exclude,') : `:(exclude)${test}`,
    ),
  ).split('\x01')) {
    const hash = block.slice(0, 40);
    if (/^[0-9a-f]{40}$/.test(hash)) code.set(hash, block.slice(40));
  }
  return text
    .split('\x01')
    .filter(Boolean)
    .map((block) => {
      const [head, ...lines] = block.split('\n').filter(Boolean);
      const [hash, author, at, ...subject] = head.split('\t');
      const numstat = lines.map((line) => {
        const [plus, minus, ...name] = line.split('\t');
        return {
          path: name.join('\t'),
          plus: plus === '-' ? null : Number(plus),
          minus: minus === '-' ? null : Number(minus),
        };
      });
      return {
        hash,
        author,
        at: new Date(at).toISOString(),
        subject: subject.join('\t'),
        files: numstat.map((file) => file.path),
        numstat,
        tests: tests.get(hash) ?? 0,
        code: code.get(hash) ?? null,
      };
    });
}

/** Entries written after their change (`for:` its first line), by the change's key. */
const lateEntries = new Map();
function lateEntry(branch, subject) {
  if (!lateEntries.has(branch)) {
    const found = new Map();
    for (const file of git('ls-tree', '--name-only', branch, ENTRIES).split('\n')) {
      if (!file.endsWith('.md')) continue;
      const entry = parseEntry(git('show', `${branch}:${file}`));
      if (entry?.for) found.set(key(entry.for), entry);
    }
    lateEntries.set(branch, found);
  }
  return lateEntries.get(branch).get(key(subject)) ?? null;
}

/** A commit as the log shows it. Its entry is read as the branch has it now. */
function change(commit, branch) {
  const entryPath = commit.files.find((file) => file.startsWith(ENTRIES) && file.endsWith('.md'));
  let entry = null;
  if (entryPath) {
    try {
      entry = parseEntry(git('show', `${branch}:${entryPath}`));
    } catch {
      // Taken out again since: the commit's first line stands in.
    }
  }
  entry ??= lateEntry(branch, commit.subject);
  // What was typed for it: its entry says, or for a change from before entries did, the past's
  // list under its key.
  const prompts = entry?.prompts.length ? entry.prompts : (past.get(key(commit.subject)) ?? []);
  // What Claude answered in between, where its entry says: only then is the thread more than
  // the prompts.
  const thread =
    entry?.prompts.length && entry.thread.some((turn) => turn.by === 'claude')
      ? entry.thread
      : null;
  const surface = entry?.surface ?? surfaceOf(commit.files, commit.subject);
  const calls = callsOf(commit, branch, entry?.replaces ?? []);
  return {
    sha: commit.hash.slice(0, 8),
    key: key(commit.subject),
    by: person(commit.author),
    at: commit.at,
    title: plainTitle(commit.subject),
    surface,
    size: sizeOf(commit.numstat, surface),
    tests: commit.tests,
    // Whether the iPhone app gets it only in a new App Store version (feedback-fix.ts).
    app: inTheApp(commit.files),
    ...(entry
      ? {
          entry: {
            title: entry.title,
            ...(entry.type ? { type: entry.type } : {}),
            summary: entry.summary,
            shots: entry.shots,
            ...(entry.ux ? { ux: true } : {}),
            ...(entry.uxSize ? { uxSize: entry.uxSize } : {}),
            ...(entry.noPrompts && !entry.prompts.length ? { noPrompts: entry.noPrompts } : {}),
          },
        }
      : {}),
    ...(prompts.length > 0 ? { prompts } : {}),
    ...(thread ? { thread } : {}),
    ...(iosBuilt.has(commit.hash) ? { ios: iosBuilt.get(commit.hash) } : {}),
    ...(calls.length > 0 ? { calls } : {}),
  };
}

const APP_CODE = /^(src|admin)\/.*\.(ts|tsx|js|mjs)$/;
const MIGRATION = /^supabase\/migrations\/.*\.sql$/;

/**
 * The database calls a change adds, takes out or rewrites (changes-lib, databaseCalls): for
 * what is not on main yet, and for main's last CALLS_DAYS days. Admin › Change log turns them
 * into how many requests a day each change adds, from the request logs.
 */
function callsOf(commit, branch, replaces) {
  if (branch === 'main' && Date.parse(commit.at) < Date.now() - CALLS_DAYS * 86_400_000) return [];
  return entryCalls(codeCalls(commit), replaces);
}

/** The calls its code adds, takes out or rewrites. */
function codeCalls(commit) {
  const code = commit.files.filter(
    (file) => APP_CODE.test(file) && !/\.test\.|__tests__/.test(file),
  );
  const migrations = commit.files.filter((file) => MIGRATION.test(file));
  if (code.length === 0 && migrations.length === 0) return [];
  const diff =
    commit.code ??
    (code.length > 0 ? git('show', '--format=', '-U0', commit.hash, '--', ...code) : '');
  // Most changes touch no call: then nothing more is read.
  if (migrations.length === 0 && !/^[+-].*\.(rpc|from)\(/m.test(diff)) return [];
  // The migrations, and every code file the diff has, as the change leaves them: one read.
  const texts = blobs(commit.hash, [...migrations, ...code]);
  const sql = migrations.map((file) => texts.get(file)).filter((text) => text !== undefined);
  return databaseCalls(diff, sql, (file) => (texts.get(file) ?? '').split('\n'));
}

/** Files as a commit has them, by path, in one `git cat-file --batch`; one taken out is missing. */
function blobs(hash, files) {
  const out = spawnSync('git', ['cat-file', '--batch'], {
    cwd: here,
    input: `${files.map((file) => `${hash}:${file}`).join('\n')}\n`,
    maxBuffer: 512 * 1024 * 1024,
  }).stdout;
  const found = new Map();
  let at = 0;
  for (const file of files) {
    const end = out.indexOf(10, at);
    const head = out.subarray(at, end).toString();
    at = end + 1;
    const size = /^\S+ blob (\d+)$/.exec(head);
    if (!size) continue; // "<name> missing"
    const length = Number(size[1]);
    found.set(file, out.subarray(at, at + length).toString());
    at += length + 1;
  }
  return found;
}

/** The past changes' prompts, by key: every file of admin/changes/prompts/. */
function pastPrompts() {
  const folder = path.join(here, 'admin/changes/prompts');
  const found = new Map();
  if (!existsSync(folder)) return found;
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
    for (const [change, prompts] of parsePastPrompts(
      readFileSync(path.join(folder, file), 'utf8'),
    )) {
      found.set(change, prompts);
    }
  }
  return found;
}

/**
 * The iPhone app is built from an ios-v<version> tag and has what main had then, so the log
 * marks the change each version was built at: everything after it is not in that app.
 */
function iosBuilds(main) {
  const built = new Map();
  for (const line of git(
    'for-each-ref',
    '--merged',
    main,
    '--format=%(refname:short)%09%(objectname)%09%(*objectname)',
    'refs/tags/ios-v*',
  ).split('\n')) {
    const [tag, object, peeled] = line.split('\t');
    if (tag) built.set(peeled || object, tag.replace(/^ios-v/, ''));
  }
  return built;
}

/**
 * What is on tests and not on main: a commit of tests whose first line main does not have, and
 * that still has something main lacks.
 *
 * The first line alone listed twice too many (73 where 36 were waiting, 2026-11-25): work that
 * went to main squashed under another line, and a change and its revert, each stayed listed for
 * good. So the two branches are compared as they are now, and each line tests has and main does
 * not is traced to the commit of tests that wrote it (git blame). A commit that wrote none of
 * them is not waiting, unless it only took lines out, or changed a picture, in a file where
 * tests still lacks something main has.
 */
function waiting(main, tests) {
  const onMain = new Set(git('log', '--format=%s', main).split('\n'));
  const listed = path.join(here, TESTS_ONLY);
  const testsOnly = new Set(
    existsSync(listed)
      ? readFileSync(listed, 'utf8')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#'))
      : [],
  );
  const candidates = commits(`${main}..${tests}`).filter(
    (commit) => !onMain.has(commit.subject) && !testsOnly.has(commit.subject),
  );
  if (candidates.length === 0) return [];

  // The lines only tests has, as [first line, how many] by file; and the files where tests
  // only lacks lines, is not text, or is gone.
  const added = new Map();
  const lacking = new Set();
  // A line main has and tests lacks, one per hunk, by file: to find the commit that took it out.
  const removed = new Map();
  let file = null;
  let removedFrom = null;
  let hunkSeen = false;
  for (const line of git('diff', '-U0', '--no-renames', main, tests).split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = null;
      removedFrom = null;
    } else if (line.startsWith('--- a/')) {
      // Stands unless lines of this file turn out to be only on tests.
      removedFrom = line.slice(6);
      lacking.add(removedFrom);
    } else if (line.startsWith('-') && removedFrom && !hunkSeen && line.trim().length > 8) {
      removed.set(removedFrom, [...(removed.get(removedFrom) ?? []), line.slice(1)]);
      hunkSeen = true;
    } else if (line.startsWith('+++ b/')) {
      file = line.slice(6);
    } else if (line.startsWith('Binary files ')) {
      const name = / and b\/(.+) differ$/.exec(line)?.[1];
      if (name) lacking.add(name);
    } else if (line.startsWith('@@ ')) {
      hunkSeen = false;
    }
    if (line.startsWith('@@ ') && file) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      const count = m ? (m[2] === undefined ? 1 : Number(m[2])) : 0;
      if (m && count > 0) added.set(file, [...(added.get(file) ?? []), [Number(m[1]), count]]);
    }
  }
  const wrote = new Set();
  for (const [name, ranges] of added) {
    lacking.delete(name);
    const lines = ranges.flatMap(([start, count]) => ['-L', `${start},+${count}`]);
    for (const line of git('blame', '-l', '-s', ...lines, tests, '--', name).split('\n')) {
      const hash = /^\^?([0-9a-f]{40})/.exec(line)?.[1];
      if (hash) wrote.add(hash);
    }
  }
  // In a file where tests only lacks lines, the commit of tests that last changed how often
  // one of those lines appears took it out (git log -S). Any commit that ever took lines out
  // of the file would bring back old changes that main has under another first line: taking
  // three lines out of Me listed November's Me changes again (the owner, 2026-12-05).
  for (const name of lacking) {
    for (const text of removed.get(name) ?? []) {
      const hash = git(
        'log',
        '-1',
        '--format=%H',
        '-S',
        text,
        `${main}..${tests}`,
        '--',
        name,
      ).trim();
      if (hash) wrote.add(hash);
    }
  }
  const tookOut = (commit) =>
    git('show', '--numstat', '--format=', '--no-renames', commit.hash)
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t'))
      .some(
        ([plus, minus, name]) =>
          lacking.has(name) && !removed.has(name) && (plus === '-' || Number(minus) > 0),
      );

  return candidates
    .filter((commit) => wrote.has(commit.hash) || tookOut(commit))
    .map((commit) => change(commit, tests));
}

/**
 * What is on staging and not on main, newest first: queued for the next release (the owner,
 * 2026-12-01: "a tab for staged changes"). Its entries and screenshots are read from staging.
 */
function staged(main, staging) {
  const onMain = new Set(git('log', '--format=%s', main).split('\n'));
  return commits(`${main}..${staging}`)
    .filter((commit) => !onMain.has(commit.subject))
    .map((commit) => change(commit, staging));
}

/** A staged change's screenshots, from staging: the build's own copy is main's. */
function copyStagedShots(list, staging, folder) {
  mkdirSync(folder, { recursive: true });
  for (const shot of list.flatMap((c) => c.entry?.shots ?? [])) {
    const to = path.join(folder, shot.file);
    if (existsSync(to)) continue;
    try {
      writeFileSync(
        to,
        execFileSync('git', ['show', `${staging}:admin/changes/shots/${shot.file}`], {
          cwd: here,
          maxBuffer: 64 * 1024 * 1024,
        }),
      );
    } catch {
      // Not on staging either: the picture is missing, not the change.
    }
  }
}

function releases(main) {
  const since = new Date(Date.now() - WEEKS * 7 * 86_400_000).toISOString();
  const tags = git('tag', '--list', 'release-*', '--sort=refname', '--merged', main)
    .split('\n')
    .filter((tag) => /^release-\d{4}-\d{2}-\d{2}T\d{4}$/.test(tag));
  // Which release first had each commit: the earliest tag it is under.
  // What the first tag brought is not known (nothing before it was timed), so it only marks
  // where the timed releases start.
  const releaseOf = new Map();
  let before = tags[0] ?? null;
  for (const tag of tags.slice(1)) {
    for (const hash of git('rev-list', '--no-merges', `${before}..${tag}`).split('\n')) {
      if (hash) releaseOf.set(hash, tag);
    }
    before = tag;
  }
  // On main since the last release: an admin-site change, or one whose release is on its way.
  const sinceLast = new Set(before ? git('rev-list', `${before}..${main}`).split('\n') : []);
  const groups = new Map();
  for (const commit of commits(main, `--since=${since}`)) {
    const tag = releaseOf.get(commit.hash);
    let group;
    if (tag) {
      const m = /^release-(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})$/.exec(tag);
      group = { id: tag, kind: 'release', at: `${m[1]}T${m[2]}:${m[3]}:00.000Z` };
    } else if (sinceLast.has(commit.hash)) {
      group = { id: 'since-last-release', kind: 'pending', at: commit.at };
    } else {
      const day = pacificDay(commit.at);
      group = { id: `day-${day}`, kind: 'day', at: commit.at };
    }
    const found = groups.get(group.id) ?? { ...group, changes: [] };
    // A day's time is its last commit's; a pending group's its newest.
    if (found.at < group.at) found.at = group.at;
    found.changes.push(change(commit, main));
    groups.set(group.id, found);
  }
  return [...groups.values()]
    .map((group) => {
      const day = pacificDay(group.at);
      return { ...group, day, week: weekOf(day) };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

function weeks() {
  const folder = path.join(here, 'admin/changes/weeks');
  if (!existsSync(folder)) return {};
  return Object.fromEntries(
    readdirSync(folder)
      .filter((file) => /^\d{4}-\d{2}-\d{2}\.md$/.test(file))
      .map((file) => [file.slice(0, 10), parseWeek(readFileSync(path.join(folder, file), 'utf8'))]),
  );
}

const main = ref('main');
const tests = ref('tests');
const staging = ref('staging');
const iosBuilt = main ? iosBuilds(main) : new Map();
const past = pastPrompts();
let body;
if (!main) {
  body = { built: new Date().toISOString(), error: 'This build has no main branch to read.' };
} else if (mode === 'waiting') {
  body = { built: new Date().toISOString(), waiting: tests ? waiting(main, tests) : [] };
} else {
  body = {
    built: new Date().toISOString(),
    surfaces: SURFACES,
    releases: releases(main),
    waiting: tests ? waiting(main, tests) : [],
    staged: staging ? staged(main, staging) : [],
    weeks: weeks(),
  };
}
mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
writeFileSync(out, JSON.stringify(body));

const shots = path.join(here, 'admin/changes/shots');
if (shotsOut && existsSync(shots)) cpSync(shots, shotsOut, { recursive: true });
if (shotsOut && staging && body.staged) copyStagedShots(body.staged, staging, shotsOut);

console.log(
  body.error ??
    `${path.basename(out)}: ${body.releases ? `${body.releases.length} releases, ` : ''}${body.waiting.length} waiting on tests${body.staged ? `, ${body.staged.length} staged` : ''}`,
);
