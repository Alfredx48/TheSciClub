// The prompt thread of a session, read from the session's own record on this computer.
//
// A change's entry ends with the prompts that led to it (admin/changes/README.md). Sessions wrote
// them from what they still had in mind, so a long conversation, or one that had been summarized
// to make room, kept the last refinements and lost the prompt that started the work. The record
// Claude Code keeps of a session (~/.claude/projects/<folder>/<session>.jsonl) has every prompt as
// it was typed, however long ago, so the entry is written from that.
//
//   node admin/prompt-thread.mjs
//     Every prompt typed in this session, in order, each ready to paste as a quote, and between
//     two prompts the start of what Claude answered, to say in one short line.
//   node admin/prompt-thread.mjs --from "a few words of the first prompt"
//     The same, from the first prompt that has those words.
//   node admin/prompt-thread.mjs --check admin/changes/entries/<entry>.md
//     What the entry leaves out: every prompt typed since the first one it quotes that it does
//     not have, and the prompts typed just before that one. Each is left out on purpose or added.
//   --session <id or path>: another session's record, not this one's.
//
// What it prints is raw, and so is the record: nothing of it goes into the repository before
// the README's rule has been applied to it (names, contact details, pasted text, secrets).
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEntry } from './changes-lib.mjs';

/** The text of a message's content: a string, or its text parts. */
const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n')
      : '';

/**
 * Whether a record line is a prompt the person typed (or a button they pressed, which arrives as
 * its words). Everything else a session is sent as "user" is not: a tool's result, a note from
 * the app or another session, a summary of the conversation so far.
 */
function typed(line) {
  if (line.type !== 'user' || line.isSidechain || line.isMeta || line.isCompactSummary)
    return false;
  const content = line.message?.content;
  if (Array.isArray(content) && content.some((part) => part?.type === 'tool_result')) return false;
  // Since late 2026 the record says who a message is from; before, only its shape does.
  if (line.origin) return line.origin.kind === 'human';
  return !/^\s*</.test(textOf(content));
}

/**
 * A session's thread, from the lines of its record (one JSON object a line): each prompt typed
 * ({ by: 'person', at, text, pictures }; during: true when it was typed while Claude was still
 * working), each question Claude asked on a card with the answer
 * chosen ({ by: 'person', at, text, asked }), and before each, the last thing Claude wrote
 * ({ by: 'claude', text }): its closing message, which the next prompt answers. The record is
 * its text, or its lines one at a time (linesOf): a long session's is too big to hold whole.
 */
export function threadOf(record) {
  const thread = [];
  const questions = new Set();
  const seen = new Set();
  let said = null;
  const person = (turn) => {
    if (said && thread.length > 0) thread.push({ by: 'claude', text: said });
    said = null;
    thread.push({ by: 'person', ...turn });
  };
  for (const raw of typeof record === 'string' ? record.split('\n') : record) {
    if (!raw.trim()) continue;
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!line || line.isSidechain) continue;
    // A prompt typed while Claude was still working is not a turn of its own in the record: it
    // is handed to Claude between two steps, as a note. It answers nothing Claude had finished
    // saying, so no line of Claude's goes before it.
    const queued = line.type === 'attachment' ? line.attachment : null;
    if (queued?.type === 'queued_command') {
      const text = textOf(queued.prompt).trim();
      if (queued.origin?.kind !== 'human' || !text || seen.has(queued.source_uuid)) continue;
      if (queued.source_uuid) seen.add(queued.source_uuid);
      thread.push({
        by: 'person',
        at: queued.timestamp ?? line.timestamp ?? '',
        text,
        pictures: 0,
        during: true,
      });
      continue;
    }
    const content = line.message?.content;
    if (line.type === 'assistant' && Array.isArray(content)) {
      const text = textOf(content).trim();
      if (text) said = text;
      for (const part of content) {
        if (part?.type === 'tool_use' && part.name === 'AskUserQuestion') questions.add(part.id);
      }
    } else if (line.type === 'user' && Array.isArray(content) && line.toolUseResult?.answers) {
      // A card's answers: the question as asked, and what was chosen or typed.
      if (!content.some((part) => questions.has(part?.tool_use_id))) continue;
      for (const [asked, answer] of Object.entries(line.toolUseResult.answers)) {
        // A card left unanswered is filled in by the app, in square brackets: nothing was typed.
        if (typeof answer === 'string' && answer.trim() && !/^\[User did not answer/.test(answer))
          // "(Recommended)" on a choice is Claude's mark, not the person's word.
          person({
            at: line.timestamp ?? '',
            text: answer.trim().replace(/ \(Recommended\)$/, ''),
            asked,
          });
      }
    } else if (typed(line) && !seen.has(line.uuid)) {
      if (line.uuid) seen.add(line.uuid);
      const text = textOf(content).trim();
      const pictures = Array.isArray(content)
        ? content.filter((part) => part?.type === 'image').length
        : 0;
      if (text || pictures) person({ at: line.timestamp ?? '', text, pictures });
    }
  }
  return thread;
}

/** A prompt's words, small, without what a note in square brackets stands for. */
const wordsOf = (text) =>
  text
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Whether an entry's prompt is this typed one. The entry's may have names and pasted text taken
 * out, so it is the same when nearly all its words are the typed one's, and it is not a small
 * piece of it.
 */
export function samePrompt(written, typedText) {
  const a = wordsOf(written);
  const b = new Set(wordsOf(typedText));
  if (a.length === 0 || b.size === 0) return false;
  const shared = a.filter((word) => b.has(word)).length;
  return shared / a.length >= 0.8 && new Set(a).size / b.size >= 0.4;
}

/**
 * Where an entry's prompts are among the prompts typed: for each, its place or -1. The longest
 * is found first (a "Yes" is typed many times, a paragraph once), taking its last match, and the
 * others are looked for around it, in order.
 */
export function placesOf(written, prompts) {
  const places = written.map(() => -1);
  if (written.length === 0) return places;
  const anchor = written.reduce(
    (best, text, at) => (text.length > written[best].length ? at : best),
    0,
  );
  for (let at = prompts.length - 1; at >= 0; at -= 1) {
    if (samePrompt(written[anchor], prompts[at].text)) {
      places[anchor] = at;
      break;
    }
  }
  if (places[anchor] < 0) return places;
  let edge = places[anchor];
  for (let w = anchor - 1; w >= 0; w -= 1) {
    for (let at = edge - 1; at >= 0; at -= 1) {
      if (samePrompt(written[w], prompts[at].text)) {
        places[w] = at;
        edge = at;
        break;
      }
    }
  }
  edge = places[anchor];
  for (let w = anchor + 1; w < written.length; w += 1) {
    for (let at = edge + 1; at < prompts.length; at += 1) {
      if (samePrompt(written[w], prompts[at].text)) {
        places[w] = at;
        edge = at;
        break;
      }
    }
  }
  return places;
}

/**
 * The lines of a record that can matter, one at a time: a session of some days is more than Node
 * holds in one string, and most of it is not conversation (what was sent to the model, file
 * snapshots), so a line that is neither the person's nor Claude's is not even decoded.
 */
export function* linesOf(file) {
  const fd = openSync(file, 'r');
  const block = Buffer.alloc(1 << 22);
  const wanted = [
    '"type":"user"',
    '"type":"assistant"',
    '"queued_command"',
    '"type": "user"',
    '"type": "assistant"',
  ];
  let held = [];
  try {
    for (;;) {
      const read = readSync(fd, block, 0, block.length, null);
      if (read === 0) break;
      let from = 0;
      for (;;) {
        const end = block.indexOf(10, from);
        if (end < 0 || end >= read) break;
        held.push(Buffer.from(block.subarray(from, end)));
        const whole = held.length === 1 ? held[0] : Buffer.concat(held);
        held = [];
        from = end + 1;
        if (wanted.some((mark) => whole.includes(mark))) yield whole.toString('utf8');
      }
      if (from < read) held.push(Buffer.from(block.subarray(from, read)));
    }
    if (held.length > 0) yield Buffer.concat(held).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** The record of a session: a path as given, or <id>.jsonl in one of Claude Code's folders. */
function recordOf(session) {
  if (session.endsWith('.jsonl')) return existsSync(session) ? session : null;
  const projects = path.join(homedir(), '.claude', 'projects');
  if (!existsSync(projects)) return null;
  for (const folder of readdirSync(projects)) {
    const file = path.join(projects, folder, `${session}.jsonl`);
    if (existsSync(file)) return file;
  }
  return null;
}

const when = (at) => (at ? at.slice(0, 16).replace('T', ' ') : '');
const short = (text, most) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most)}…` : line;
};
const quote = (text) =>
  text
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n');

function main(args) {
  const option = (name) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const session = option('--session') ?? process.env.CLAUDE_CODE_SESSION_ID;
  if (!session) {
    console.error('Which session? Pass --session <id or path>: this is not run by Claude Code.');
    return 1;
  }
  const file = recordOf(session);
  if (!file) {
    console.error(`No record of session ${session} on this computer (~/.claude/projects).`);
    return 1;
  }
  const thread = threadOf(linesOf(file));
  const prompts = thread.filter((turn) => turn.by === 'person');
  const raw =
    'Raw, from the record, times in UTC: apply the rule in admin/changes/README.md before writing any down.';

  const entryPath = option('--check');
  if (entryPath) {
    const entry = parseEntry(readFileSync(entryPath, 'utf8'));
    const written = entry?.prompts ?? [];
    if (written.length === 0) {
      console.log(`${entryPath} quotes no prompt. Start with: node admin/prompt-thread.mjs`);
      return 1;
    }
    const places = placesOf(written, prompts);
    const found = places.filter((at) => at >= 0);
    written.forEach((text, at) => {
      if (places[at] < 0)
        console.log(`Not typed in this session, as the entry has it: "${short(text, 90)}"`);
    });
    if (found.length === 0) return 1;
    const first = Math.min(...found);
    const have = new Set(found);
    const before = prompts.slice(Math.max(0, first - 3), first);
    const left = prompts
      .map((turn, at) => ({ turn, at }))
      .filter(({ at }) => at > first && !have.has(at));
    console.log(`# ${raw}`);
    console.log(
      `\nThe entry quotes ${written.length}; its first was typed ${when(prompts[first].at)}.`,
    );
    console.log('\nTyped just before it. Does the thread start earlier?');
    for (const turn of before) console.log(`  ${when(turn.at)}  ${short(turn.text, 110)}`);
    if (before.length === 0) console.log('  (nothing: it opened the session)');
    console.log(`\nTyped since and not in the entry: ${left.length}.`);
    for (const { turn } of left) console.log(`  ${when(turn.at)}  ${short(turn.text, 110)}`);
    if (left.length > 0)
      console.log(
        '\nEach of these is added, or left out because it is about something else or only released it.',
      );
    return left.length > 0 ? 2 : 0;
  }

  const words = option('--from')?.toLowerCase();
  let start = 0;
  if (words) {
    start = thread.findIndex(
      (turn) => turn.by === 'person' && turn.text.toLowerCase().includes(words),
    );
    if (start < 0) {
      console.error(`No prompt typed in this session has "${words}".`);
      return 1;
    }
  }
  const shown = thread.slice(start);
  console.log(
    `# ${shown.filter((turn) => turn.by === 'person').length} of ${prompts.length} prompts. ${raw}`,
  );
  for (const turn of shown) {
    if (turn.by === 'claude') {
      console.log(`\nClaude: ${short(turn.text, 320)}`);
      continue;
    }
    const pictures = turn.pictures
      ? `, with ${turn.pictures} picture${turn.pictures > 1 ? 's' : ''}`
      : '';
    console.log(
      `\n# ${when(turn.at)}${pictures}${turn.during ? ', typed while Claude was working' : ''}${turn.asked ? `, answering: ${short(turn.asked, 200)}` : ''}`,
    );
    if (turn.text) console.log(quote(turn.text));
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
