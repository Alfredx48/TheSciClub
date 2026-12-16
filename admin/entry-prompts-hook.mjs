// Holds back a commit whose change-log entry may be missing prompts, once, and says which.
//
// The owner, 2026-12-13: "our changelog updates are not logging all the prompts that went into
// them. Just some fine tuning prompts." The README asks for the whole thread, read from the
// session's record with prompt-thread.mjs --check, but sessions wrote the entry from what they
// had in mind and skipped the check: an entry quoted "Yes, match them" and not the two prompts
// that asked for the change, another its refinement and not the prompt that started it.
//
// So Claude Code runs this before each Bash command (a PreToolUse hook: .claude/settings.json in
// this repository, or a person's own settings when their sessions start outside it). For a
// `git commit` that adds or changes an entry under admin/changes/entries/, it compares the
// entry's prompts with the session's record and, the first time it sees that entry as it is,
// stops the commit with what the record has around them: the prompts typed before its first
// (where the work may have started) and those typed since that it lacks. Claude adds the ones
// that belong and commits again; the same entry, unchanged, then goes through, so a prompt left
// out on purpose (about something else, or only "Stage it") does not hold anything up.
//
// One kind is held every time (the owner, 2026-12-15, when two entries reached the change log with
// no prompts at all): an entry with no "## Prompts" and no `prompts: none, <why>` in its header,
// with or without a session record to compare. Committing it again unchanged no longer lets it by.
//
// Reads the hook's JSON on stdin; prints a decision on stdout. Anything unexpected lets the
// command through: a check that cannot run must never stop work.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEntry } from './changes-lib.mjs';
import { linesOf, placesOf, threadOf } from './prompt-thread.mjs';

const ENTRIES = 'admin/changes/entries/';

/** The folder a command commits in: its `cd <dir> &&`, its `git -C <dir>`, or the session's. */
export function commitFolder(command, cwd) {
  const unquote = (word) => word.replace(/^(['"])(.*)\1$/, '$2');
  const cd =
    /(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*(?:&&|;)[\s\S]*?\bgit\b[\s\S]*?\bcommit\b/.exec(
      command,
    );
  const dashC = /\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)\s+(?:-\S+\s+)*commit\b/.exec(command);
  const dir = dashC?.[1] ?? cd?.[1];
  if (!dir) return cwd;
  const plain = unquote(dir).replace(/^~(?=\/|$)/, process.env.HOME ?? '~');
  return path.resolve(cwd, plain);
}

/** Whether a shell command runs `git commit` (not cherry-pick, rebase, or a word in a message). */
export function isCommit(command) {
  return /(?:^|&&|;|\|\||\n)\s*(?:cd\s+\S+\s*&&\s*)?git\s+(?:-C\s+\S+\s+|-c\s+\S+\s+)*commit\b/.test(
    command,
  );
}

const short = (text, most) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most)}…` : line;
};
const when = (at) => (at ? at.slice(0, 16).replace('T', ' ') : '');

/**
 * What to say about one entry, or null when there is nothing to ask: its prompts against the
 * prompts typed in the session (from threadOf).
 */
export function entryReport(file, text, prompts) {
  const written = parseEntry(text)?.prompts ?? [];
  // None at all is promptless()'s to say, every time.
  if (written.length === 0) return null;
  const places = placesOf(written, prompts);
  const found = places.filter((at) => at >= 0);
  // Written in another session (a change carried over, or somebody else's entry touched up):
  // this record cannot say what it lacks.
  if (found.length === 0) return null;
  const first = Math.min(...found);
  const have = new Set(found);
  const before = prompts.slice(Math.max(0, first - 4), first);
  const left = prompts
    .map((turn, at) => ({ turn, at }))
    .filter(({ at }) => at > first && !have.has(at));
  if (before.length === 0 && left.length === 0) return null;
  const lines = [
    `${file} quotes ${written.length} prompt${written.length === 1 ? '' : 's'}, the first typed ${when(prompts[first].at)} (UTC).`,
  ];
  if (before.length > 0) {
    lines.push(
      '',
      'Typed just before its first. Did the work start in one of these? Then the thread starts there:',
    );
    for (const turn of before) lines.push(`  ${when(turn.at)}  ${short(turn.text, 160)}`);
  }
  if (left.length > 0) {
    lines.push('', `Typed since its first and not in it (${left.length}):`);
    for (const { turn } of left) lines.push(`  ${when(turn.at)}  ${short(turn.text, 160)}`);
  }
  return lines.join('\n');
}

/**
 * What to say about an entry that quotes no prompts and gives no reason (held every time), or
 * null. An entry that cannot be read is left to the change log.
 */
export function promptless(file, text) {
  const entry = parseEntry(text);
  if (!entry || entry.prompts.length > 0 || entry.noPrompts) return null;
  return `${file} has no "## Prompts". Every entry ends with the whole thread that led to it: run \`node admin/prompt-thread.mjs\` and quote it as admin/changes/README.md says. Where nobody typed any (an automated run), say so in its header instead, \`prompts: none, <why>\`. Until it has one or the other, this commit is held every time.`;
}

/** The entries a commit in `dir` would add or change: staged, or every tracked change with -a. */
function entriesCommitted(dir, command) {
  const all = /\scommit\b[^|;&]*\s-(?:[a-zA-Z]*a[a-zA-Z]*)\b|\s--all\b/.test(command);
  const args = all
    ? ['diff', 'HEAD', '--name-only', '--diff-filter=AM', '--', ENTRIES]
    : ['diff', '--cached', '--name-only', '--diff-filter=AM', '--', ENTRIES];
  const out = execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  const top = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).trim();
  return out
    .split('\n')
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({ name, full: path.join(top, name) }));
}

/** Entries already shown once, as they were, so the second commit of the same text goes through. */
function ledger(session) {
  const folder = path.join(tmpdir(), 'entry-prompts');
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${session || 'unknown'}.json`);
  let seen = [];
  try {
    seen = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  return {
    has: (hash) => seen.includes(hash),
    add: (hashes) => writeFileSync(file, JSON.stringify([...seen, ...hashes])),
  };
}

export function decide(input) {
  const command = input?.tool_input?.command;
  if (typeof command !== 'string' || !isCommit(command)) return null;
  const dir = commitFolder(command, input.cwd ?? process.cwd());
  const entries = entriesCommitted(dir, command);
  if (entries.length === 0) return null;
  const record = input.transcript_path;
  const prompts =
    record && existsSync(record)
      ? threadOf(linesOf(record)).filter((turn) => turn.by === 'person')
      : null;
  const seen = ledger(input.session_id);
  const reports = [];
  const hashes = [];
  let always = false;
  for (const { name, full } of entries) {
    const text = readFileSync(full, 'utf8');
    const none = promptless(name, text);
    if (none) {
      reports.push(none);
      always = true;
      continue;
    }
    // Without the session's record there is nothing to compare its prompts with.
    if (!prompts) continue;
    const hash = createHash('sha256').update(`${name}\n${text}`).digest('hex');
    if (seen.has(hash)) continue;
    const report = entryReport(name, text, prompts);
    if (report) {
      reports.push(report);
      hashes.push(hash);
    }
  }
  if (reports.length === 0) return null;
  seen.add(hashes);
  return [
    'Before this commit: check that the change-log entry has every prompt that led to the change (admin/changes/README.md, "## Prompts").',
    '',
    ...reports.flatMap((report) => [report, '']),
    'Add each prompt that belongs: the one that started the work, and every correction, question and answer along the way. Leave out only what was about something else or only released it ("Stage it"). Apply the README\'s rule to each (names, contact details, pasted text) before writing it down.',
    always
      ? 'Then run the commit again. An entry with no prompts and no reason is held every time; any other, as it is then, will not be held a second time.'
      : 'Then run the same commit again: this entry, as it is then, will not be held a second time.',
  ].join('\n');
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let reason = null;
  try {
    reason = decide(JSON.parse(raw));
  } catch {
    reason = null;
  }
  if (reason) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      }),
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
