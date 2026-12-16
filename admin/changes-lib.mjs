// What the change log (admin/changes.mjs) works out without git: the week a release falls in,
// the part of the club a change touched, and what a change's own entry says. Apart from the
// script so that it can be tested (admin/changes-lib.test.ts).

const ZONE = 'America/Los_Angeles';

/** Who a commit's author is, as the club knows them. */
const PEOPLE = { 'anatol-AbleBodied': 'Wojtek', 'Alfred Shaheen': 'Alfred', Alfredx48: 'Alfred' };
export const person = (name) => PEOPLE[name] ?? name;

/** The Pacific calendar day of a moment: '2026-11-24'. A release at 11 PM is that day's. */
export function pacificDay(iso) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso));
  const part = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The Monday of a day's week. Weeks run Monday to Sunday. */
export function weekOf(day) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** A commit's first line without the "(the owner, 2026-11-20)" it ends with, and not too long. */
export function plainTitle(subject) {
  const text = subject.replace(/\s*\((the owner|screenshot review|the test site)[^)]*\)\s*$/i, '');
  if (text.length <= 240) return text;
  // Cut between words, and not in the middle of something in brackets.
  const cut = text
    .slice(0, 240)
    .replace(/\s+\S*$/, '')
    .replace(/\s*\([^)]*$/, '');
  return `${cut.replace(/[\s,;:.]+$/, '')}…`;
}

/**
 * The parts of the club, in the order By surface lists them. The first nine are what a member
 * or an administrator sees. Behind the scenes is what nobody sees (deploys, scripts, notes),
 * and Other, last, is what belongs to no one of them: shared code, a database change that names
 * none (the owner, 2026-11-25: "have an other category as well").
 */
export const SURFACES = [
  'Home',
  'Peers',
  'Chat',
  'Events',
  'Me',
  'Joining',
  'Notifications',
  'Admin',
  'iPhone app',
  'Behind the scenes',
  'Other',
];

/**
 * How big a UX change is for whoever uses the screen (the owner, 2026-12-07: "categorize the UX
 * changes as small, medium, large, and huge"), as its entry says after `ux:`. Small is a detail on
 * a screen, medium one screen that looks or works differently, large a new screen, several
 * screens or another way to get something done, huge a part of the club new or changed throughout.
 */
export const UX_SIZES = ['small', 'medium', 'large', 'huge'];

/** Which part a file belongs to: the first rule its path matches. */
const RULES = [
  [/^src\/(routes|lib)\/home/, 'Home'],
  [/^src\/routes\/(peers|profile|map|introductions)\//, 'Peers'],
  [/^src\/lib\/(peers|blocks|directory)/, 'Peers'],
  [/^src\/routes\/(chat|strikes)\//, 'Chat'],
  [/^src\/lib\/chat\//, 'Chat'],
  [/^src\/routes\/(events|public-event|reviews)\//, 'Events'],
  [/^src\/lib\/(events|calendar|reviews)/, 'Events'],
  [/^supabase\/functions\/(event|calendar)/, 'Events'],
  [/^src\/routes\/(me|wheelies)\//, 'Me'],
  [/^src\/lib\/wheelies/, 'Me'],
  [/^src\/routes\/(notifications)\//, 'Notifications'],
  [/^src\/lib\/(push|notifications)/, 'Notifications'],
  [/^supabase\/functions\/(push|notify|email-digest)/, 'Notifications'],
  [
    /^src\/routes\/(onboarding|invites|request-invite|auth-confirm|app-sign-in|reset-password|about|legal)\//,
    'Joining',
  ],
  [/^src\/lib\/(invites|join|onboarding|passkeys|auth)/, 'Joining'],
  [/^supabase\/functions\/(invite|join)/, 'Joining'],
  [/^(src\/routes\/(admin|stats)\/|admin\/|cloudflare\/admin\/|vite\.admin\.config\.ts$)/, 'Admin'],
  [/^(ios\/|capacitor\.config|src\/lib\/native)/, 'iPhone app'],
  [/^(src\/|public\/|index\.html$|supabase\/)/, 'Other'],
];
const SEEN_BY_MEMBERS = new Set(SURFACES.slice(0, 9));

/**
 * For a change whose files say no part (a database change, shared code): the part its first line
 * names, the first of these it matches. A guess, which a change's entry overrules.
 */
const WORDS = [
  [/\b(iphone|ios|app store|testflight|capacitor)\b/i, 'iPhone app'],
  [/\b(notif\w*|push(es)?|bell|digest|remind\w*)\b/i, 'Notifications'],
  [
    /\b(invit\w*|join\w*|onboarding|sign(s|ed|ing)?[- ]in|qr|passkeys?|password|welcome|about us)\b/i,
    'Joining',
  ],
  [/\b(events?|rsvp\w*|check(s|ed)?[- ]in\w*|calendar|guests?|going)\b/i, 'Events'],
  [
    /\b(chats?|messages?|conversations?|rooms?|posts?|repl(y|ies)|questions?|votes?|boosts?|anonymous\w*|strikes?|typing)\b/i,
    'Chat',
  ],
  [/\b(peers?|profiles?|mentors?|injur\w*|bands?|levels?|organizations?|staff)\b/i, 'Peers'],
  [/\b(home(?! screen)|feed)\b/i, 'Home'],
  [/\b(me|settings|wheelie\w*|journey)\b/i, 'Me'],
  [/\b(admin\w*|stats|debug)\b/i, 'Admin'],
];

/**
 * The part of the club a change touched, from the files it changed: the part with the most of
 * them among the parts members see; failing that the part its first line names; then Other for
 * shared code or the database; and anything else (deploys, scripts, notes) is behind the scenes.
 * The change log's own files are not counted, so an entry does not make its change an Admin one.
 */
export function surfaceOf(paths, subject = '') {
  const counts = new Map();
  for (const path of paths) {
    if (path.startsWith('admin/changes/')) continue;
    const surface = RULES.find(([pattern]) => pattern.test(path))?.[1];
    if (surface) counts.set(surface, (counts.get(surface) ?? 0) + 1);
  }
  const most = (allowed) =>
    [...counts]
      .filter(([surface]) => allowed(surface))
      .sort((a, b) => b[1] - a[1] || SURFACES.indexOf(a[0]) - SURFACES.indexOf(b[0]))[0]?.[0];
  return (
    most((surface) => SEEN_BY_MEMBERS.has(surface)) ??
    WORDS.find(([pattern]) => pattern.test(subject))?.[1] ??
    most((surface) => surface === 'Other') ??
    'Behind the scenes'
  );
}

/** A test: a Vitest file, or one of the database's probes (supabase/tests/*.sql). */
const TEST_FILE =
  /(\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\/|^src\/test\/|^supabase\/tests\/)/;
const PROBE = /^supabase\/tests\/[^/]+\.sql$/;
/** Not code: notes, pictures, the lockfile, the change log's own entries. */
const NOT_CODE =
  /(^admin\/changes\/|\.(md|txt|jpe?g|png|gif|webp|svg|ico|pdf|snap)$|(^|\/)(pnpm-lock\.yaml|package-lock\.json)$)/;

/**
 * How big a change is (the owner, 2026-11-25: "change size (lines of code and number of
 * surfaces/tabs impacted)"): the lines of code it added and took out, tests, notes and pictures
 * left out; and the parts of the club members or administrators see that its files belong to,
 * with the one it is listed under.
 *
 * files: [{ path, plus, minus }] from `git log --numstat`, plus and minus null for a picture.
 */
export function sizeOf(files, surface) {
  let lines = 0;
  const parts = new Set(SEEN_BY_MEMBERS.has(surface) ? [surface] : []);
  for (const { path, plus, minus } of files) {
    if (path.startsWith('admin/changes/')) continue;
    const part = RULES.find(([pattern]) => pattern.test(path))?.[1];
    if (part && SEEN_BY_MEMBERS.has(part)) parts.add(part);
    if (TEST_FILE.test(path) || NOT_CODE.test(path) || plus === null) continue;
    lines += plus + (minus ?? 0);
  }
  return { lines, surfaces: SURFACES.filter((s) => parts.has(s)) };
}

/** A test case's first line: it(, test(, it.each(…)(, Deno.test(. */
const CASE = /^([+-])\s*(?:it|test|Deno\.test)\b(?:\.\w+)*\s*[(`]/;

/**
 * How many tests a change added (the owner, 2026-11-25), less any it took out: from its patch
 * of test files (`git log -p -U0`), the test cases begun on lines it added or removed, and a
 * database probe for each file of them it added or removed. A test renamed counts as neither.
 */
export function testsAdded(patch) {
  let count = 0;
  let from = null;
  let file = null;
  // Between a file's "diff --git" and its first hunk: where its names are.
  let header = false;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      header = true;
      from = null;
      file = null;
    } else if (header && line.startsWith('--- ')) {
      from = line === '--- /dev/null' ? null : line.slice(6);
    } else if (header && line.startsWith('+++ ')) {
      file = line === '+++ /dev/null' ? null : line.slice(6);
      // A probe is one test, its whole file.
      if (file && PROBE.test(file) && from === null) count += 1;
      if (file === null && from && PROBE.test(from)) count -= 1;
    } else if (line.startsWith('@@')) {
      header = false;
    } else if (!header && !PROBE.test(file ?? from ?? '')) {
      const m = CASE.exec(line);
      if (m) count += m[1] === '+' ? 1 : -1;
    }
  }
  return count;
}

/**
 * A change's entry (admin/changes/entries/*.md):
 *
 *   ---
 *   title: Chat scrolls to the message you just sent
 *   surface: Chat
 *   type: fix
 *   ux: small
 *   replaces: chat_my_threads, table:chat_posts
 *   ---
 *   Two lines in plain words: what changed, and what it was like before.
 *
 *   ![Before](shots/2026-11-25-chat-scroll-before.jpg)
 *   ![After](shots/2026-11-25-chat-scroll-after.jpg)
 *
 *   ## Prompts
 *
 *   > When I chat with someone, every time I type a message I have to scroll to the bottom.
 *
 *   > Just auto scroll.
 *
 * Null when it has no title: the change is then listed by its commit's first line.
 */
export function parseEntry(text) {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!match) return null;
  // What was typed is kept apart: none of it is the summary, and a picture in it is not a shot.
  const heading = /^##\s+Prompts\s*$/im.exec(match[2]);
  const above = heading ? match[2].slice(0, heading.index) : match[2];
  const below = heading ? match[2].slice(heading.index + heading[0].length) : '';
  const field = (name) =>
    new RegExp(`^${name}:\\s*(.+)$`, 'm')
      .exec(match[1])?.[1]
      .trim()
      .replace(/^["']|["']$/g, '');
  const title = field('title');
  if (!title) return null;
  const shots = [];
  const body = above.replace(/!\[([^\]]*)\]\(shots\/([A-Za-z0-9._-]+)\)/g, (_, label, file) => {
    shots.push({ label: label.trim(), file });
    return '';
  });
  const named = field('surface');
  const type = field('type')?.toLowerCase();
  const uxSaid = (field('ux') ?? '').toLowerCase();
  const uxSize = UX_SIZES.includes(uxSaid) ? uxSaid : null;
  return {
    title,
    // What kind of change: something new, something made better, or something mended.
    type: ['new', 'improved', 'fix'].includes(type) ? type : null,
    surface: SURFACES.find((s) => s.toLowerCase() === named?.toLowerCase()) ?? null,
    summary: body.replace(/\s+/g, ' ').trim(),
    shots,
    // A UX change (the owner, 2026-12-07): something looks or works differently. Said by the
    // entry, so a change that should have screenshots and has none can be seen to lack them.
    // How big it is for whoever uses the screen (2026-12-07), which says it is one too.
    ux: uxSize !== null || /^(yes|true)$/.test(uxSaid),
    uxSize,
    prompts: parsePrompts(below),
    // With what Claude answered in between, where the entry says: the whole thread, in order.
    thread: parseThread(below),
    // Written after its change went out: the change's commit first line, whole.
    for: field('for') ?? null,
    // Why it quotes no prompts, where none were typed (`prompts: none, an automated run`):
    // without it, an entry with no "## Prompts" is held at commit and marked in the change log.
    noPrompts: field('prompts') ?? null,
    // The database calls it replaces, where its code cannot show it (entryCalls).
    replaces: (field('replaces') ?? '')
      .split(/[\s,]+/)
      .map((name) => name.replace(/[`'"()]/g, ''))
      .filter((name) => /^((rpc|table):)?[a-z][a-z0-9_]{2,62}$/.test(name))
      .map((name) => (name.includes(':') ? name : `rpc:${name}`)),
  };
}

/**
 * A change's calls with the ones its entry says it replaces (the owner, 2026-12-14: "account for
 * RPCs that went away with each change"): a screen that stops using a hook, or a call swapped for
 * one in another file, leaves the old call's code where it was, so only the entry can say.
 * A call the code already lists as taken out stays so; one only touched, or a fallback, is marked
 * replaced; any other is added as replaced.
 */
export function entryCalls(calls, replaces) {
  if (replaces.length === 0) return calls;
  const out = calls.map((call) =>
    !replaces.includes(call.endpoint)
      ? call
      : call.kind === 'touched'
        ? { ...call, kind: 'replaced' }
        : call.kind === 'fallback'
          ? { ...call, replaced: true }
          : call,
  );
  for (const endpoint of replaces) {
    if (!out.some((call) => call.endpoint === endpoint)) out.push({ endpoint, kind: 'replaced' });
  }
  return out;
}

/**
 * The conversation that led to a change, as an entry lists it under "## Prompts": what the person
 * typed (the owner, 2026-11-25: "add all the prompts used for each change"), each prompt a quote,
 * its lines starting ">", in the order typed; and, since 2026-12-07, what Claude answered in
 * between where the next prompt needs it, a paragraph that starts "Claude:". A line that is
 * neither ends a prompt and is not kept, so a blank line stands between two prompts, and ">"
 * alone is a blank line inside one.
 */
export function parseThread(text) {
  const thread = [];
  let turn = null;
  const end = () => {
    const said = turn?.lines.join('\n').trim();
    if (said) thread.push({ by: turn.by, text: said });
    turn = null;
  };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const quoted = /^ {0,3}> ?(.*)$/.exec(line);
    const answered = quoted ? null : /^Claude:\s*(.*)$/i.exec(line);
    if (quoted) {
      if (turn?.by !== 'person') end();
      turn ??= { by: 'person', lines: [] };
      turn.lines.push(quoted[1]);
    } else if (answered) {
      end();
      turn = { by: 'claude', lines: [answered[1]] };
    } else if (turn?.by === 'claude' && line.trim()) {
      // Claude's line runs on to the next blank line.
      turn.lines.push(line.trim());
    } else end();
  }
  end();
  return thread;
}

/** Only what the person typed, of an entry's "## Prompts": each prompt, in order. */
export function parsePrompts(text) {
  return parseThread(text)
    .filter((turn) => turn.by === 'person')
    .map((turn) => turn.text);
}

/**
 * The prompts of the changes made before entries carried them (admin/changes/prompts/*.json),
 * by the change's key: { "<key>": { "change": "its first line", "prompts": ["…"] } }.
 * Anything that is not that is left out, not guessed at.
 */
export function parsePastPrompts(text) {
  const found = new Map();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return found;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return found;
  for (const [key, value] of Object.entries(body)) {
    const prompts = Array.isArray(value?.prompts)
      ? value.prompts.filter((prompt) => typeof prompt === 'string' && prompt.trim())
      : [];
    if (/^[0-9a-f]{12}$/.test(key) && prompts.length > 0) found.set(key, prompts);
  }
  return found;
}

/** A week's summary (admin/changes/weeks/<its Monday>.md): its lines, seven at most. */
export function parseWeek(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*]\s+/, '').trim())
    .filter((line) => line && !line.startsWith('#'))
    .slice(0, 7);
}

/** How far around a new call its neighbours are looked for, in lines. */
const NEAR = 25;
/** A quoted name that could be a function or table: snake_case, small letters. */
const NAME = /['"`]([a-z][a-z0-9_]{2,62})['"`]/g;
const CALLS = /\.(rpc|from)\(\s*['"`](\w+)/g;
const LOOP = /\.map\(|\.flatMap\(|\.forEach\(|\bfor\s*\(/;
/** A file that can make a call: code, not an entry, a note or a migration. */
const CODE_FILE = /\.(ts|tsx|js|mjs)$/;
/** How far above a call a fallback is looked for, in lines, and what says one. */
const FALLBACK_LINES = 15;
const FALLBACK = /PGRST202|legacy|fallback/i;
/** A line that is only a comment: a name in it is not a call. */
const COMMENT = /^\s*(\/\/|\/\*|\*)/;

/**
 * The database calls a change adds, takes out or rewrites (the owner, 2026-12-03: "estimate RPC
 * count impact before a change is pushed ... put all these estimates on admin for everyone to
 * see"). Endpoints are named as the request logs name them: rpc:<function>, table:<name>.
 *
 *   added      a call its app code now makes: .rpc('x'), .from('x'), or the quoted name of a
 *              function or view its own migrations create (a read through a variable). With
 *              `near`, the quoted names within NEAR lines of it, as the file is left: whichever
 *              of them is a live call is the guess at how often the new one runs. `perItem` when
 *              it is made inside a loop.
 *   removed    a call a file no longer makes anywhere (a comment that names it is not a call).
 *   touched    a call made before that the change takes a place of out, or moves, but that is
 *              still made (2026-12-14): it may now run more or less often, which only the request
 *              logs can say, so it is measured once released and not guessed at before.
 *
 * Calls that went away count too (the owner, 2026-12-14: "they only count the RPC count for new
 * functions, but do not subtract the RPC counts that the new functions replaced"):
 *
 *   - `replaced` on a fallback: one the change took off the main path, so that it runs only
 *     while the database lacks the newer function. Once the migration is applied it stops.
 *   - What the code cannot show (a screen that stops using a hook, a call swapped for one in
 *     another file) its entry says, as `replaces:` (entryCalls).
 *
 * A call taken out of one place and made again in another, or a line that makes it edited, is
 * the same call moved, not a new one: no more places make it than before (the owner,
 * 2026-12-07: five reads moved into one fallback were counted as +961 a day). One moved into a
 * loop is still added.
 *
 *   fallback   an added call made only when the database lacks a newer function (PGRST202, or
 *              "fallback" or "legacy" in the FALLBACK_LINES above it): it runs while the release
 *              waits on its migration, so it is listed but not guessed at.
 *   rewritten  a function its migrations replace that its code does not newly call: the same
 *              calls, each perhaps costing more or less.
 *
 * `diff` is the change's app code as `git show -U0` gives it, `sql` its migrations' text, and
 * `after(path)` a file's lines as the change leaves it. A name alone on its line is an entry in a
 * list (the kept reads), not a call.
 */
export function databaseCalls(diff, sql, after) {
  const fns = new Set();
  const views = new Set();
  for (const text of sql) {
    const plain = text.replace(/--.*$/gm, '');
    for (const m of plain.matchAll(
      /create\s+(?:or\s+replace\s+)?function\s+(?:(\w+)\.)?"?(\w+)"?\s*\(/gi,
    )) {
      if (!m[1] || m[1].toLowerCase() === 'public') fns.add(m[2]);
    }
    for (const m of plain.matchAll(
      /create\s+(?:or\s+replace\s+)?(?:materialized\s+)?(?:view|table)\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi,
    )) {
      views.add(m[1]);
    }
  }
  const made = (name) => (views.has(name) ? `table:${name}` : fns.has(name) ? `rpc:${name}` : null);

  const added = new Map();
  const gone = new Map();
  // Places a call is made, in the lines the change takes out and in those it adds.
  const takenOut = new Map();
  const putIn = new Map();
  const tally = (map, endpoint) => map.set(endpoint, (map.get(endpoint) ?? 0) + 1);
  let file = null;
  // The file as it was, for one the change deletes (+++ /dev/null).
  let was = null;
  let loaded = null;
  // The file as the change leaves it, read only once a line of it needs it.
  const lines = () => {
    loaded ??= file ? after(file) : [];
    return loaded;
  };
  let at = 0;
  // Only code makes calls: a change-log entry or a note that names one in backticks does not.
  let code = true;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git')) {
      code = CODE_FILE.test(line);
      continue;
    }
    if (line.startsWith('+++ ')) {
      file = line === '+++ /dev/null' ? null : line.slice(6);
      loaded = null;
      continue;
    }
    if (line.startsWith('--- ')) {
      was = line === '--- /dev/null' ? null : line.slice(6);
      continue;
    }
    if (!code) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk) {
      at = Number(hunk[1]);
      continue;
    }
    if (line.startsWith('-')) {
      for (const m of line.matchAll(CALLS)) {
        const endpoint = `${m[1] === 'rpc' ? 'rpc' : 'table'}:${m[2]}`;
        tally(takenOut, endpoint);
        // Still made somewhere in the file: only moved. A file deleted makes none of its
        // calls (2026-12-08: Online now's removal, its whole file, listed none).
        if (!file) {
          if (was) gone.set(endpoint, was);
        } else if (
          !lines().some(
            (l) => !COMMENT.test(l) && (l.includes(`'${m[2]}'`) || l.includes(`"${m[2]}"`)),
          )
        ) {
          gone.set(endpoint, file);
        }
      }
      continue;
    }
    if (!line.startsWith('+') || !file) continue;
    const index = at - 1;
    at++;
    const names = new Set();
    const sites = [];
    for (const m of line.matchAll(CALLS)) {
      const endpoint = `${m[1] === 'rpc' ? 'rpc' : 'table'}:${m[2]}`;
      names.add(endpoint);
      sites.push(endpoint);
    }
    if (!/^\+\s*['"`]\w+['"`],?\s*$/.test(line)) {
      for (const m of line.matchAll(NAME)) {
        const endpoint = made(m[1]);
        if (endpoint) names.add(endpoint);
      }
    }
    if (names.size === 0) continue;
    const text = lines();
    const near = new Set();
    for (let i = Math.max(0, index - NEAR); i < Math.min(text.length, index + NEAR); i++) {
      for (const m of text[i].matchAll(NAME)) near.add(m[1]);
    }
    const perItem = LOOP.test(text.slice(Math.max(0, index - 3), index + 1).join('\n'));
    const fallback = FALLBACK.test(
      text.slice(Math.max(0, index - FALLBACK_LINES), index + 1).join('\n'),
    );
    // A fallback is not one more place that makes the call.
    if (!fallback) for (const endpoint of sites) tally(putIn, endpoint);
    for (const endpoint of names) {
      const own = endpoint.split(':')[1];
      const before = added.get(endpoint);
      const merged = new Set([...(before?.near ?? []), ...near]);
      merged.delete(own);
      added.set(endpoint, {
        endpoint,
        kind: 'added',
        near: [...merged].sort(),
        perItem: perItem || (before?.perItem ?? false),
        // A fallback only if every place that makes it is one.
        fallback: fallback && (before?.fallback ?? true),
        at: before?.at ?? `${file}:${String(index + 1)}`,
      });
    }
  }
  const moved = (call) => {
    const out = takenOut.get(call.endpoint) ?? 0;
    return !call.perItem && out > 0 && (putIn.get(call.endpoint) ?? 0) <= out;
  };
  const calls = [];
  for (const { fallback, ...call } of added.values()) {
    // Taken out of the main path and made from then on only as a fallback.
    const replaced = fallback && (takenOut.get(call.endpoint) ?? 0) > 0;
    if (replaced) {
      calls.push({ ...call, kind: 'fallback', replaced });
    } else if (moved(call)) {
      calls.push({ endpoint: call.endpoint, kind: 'touched', at: call.at });
    } else if (fallback) {
      calls.push({ ...call, kind: 'fallback' });
    } else {
      calls.push(call);
    }
  }
  for (const [endpoint, where] of gone) {
    if (!added.has(endpoint)) calls.push({ endpoint, kind: 'removed', at: where });
  }
  for (const endpoint of takenOut.keys()) {
    if (!added.has(endpoint) && !gone.has(endpoint)) calls.push({ endpoint, kind: 'touched' });
  }
  for (const fn of fns) {
    if (!added.has(`rpc:${fn}`)) calls.push({ endpoint: `rpc:${fn}`, kind: 'rewritten' });
  }
  return calls;
}
