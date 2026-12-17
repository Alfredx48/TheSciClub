import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decide } from './entry-prompts-hook.mjs';

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A repository with one entry staged, as `git commit` would find it. */
function staged(text) {
  const dir = mkdtempSync(path.join(tmpdir(), 'entry-hook-'));
  made.push(dir);
  execFileSync('git', ['init', '-q', dir]);
  mkdirSync(path.join(dir, 'admin/changes/entries'), { recursive: true });
  writeFileSync(path.join(dir, 'admin/changes/entries/2026-12-15-a-change.md'), text);
  execFileSync('git', ['-C', dir, 'add', '.']);
  return dir;
}

const commit = (dir) => ({
  tool_name: 'Bash',
  tool_input: { command: 'git commit -m "A change"' },
  cwd: dir,
  // A session nobody else uses, with no record to read (another tool, or a cloud run).
  session_id: `test-${path.basename(dir)}`,
});

describe('entry-prompts hook', () => {
  // Two entries with no prompts at all reached the change log (2026-12-13): the hook held each
  // commit once, and needed the session's record before it looked at all.
  it('holds an entry with no prompts every time, record or none, until it says why', () => {
    const header = '---\ntitle: A change\nsurface: Admin\ntype: fix\n---\nWhat changed.\n';
    const dir = staged(header);
    expect(decide(commit(dir))).toMatch(/has no "## Prompts"[\s\S]*held every time/);
    expect(decide(commit(dir))).toMatch(/has no "## Prompts"/);

    const reasoned = staged(
      header.replace('type: fix\n', 'type: fix\nprompts: none, a nightly job\n'),
    );
    expect(decide(commit(reasoned))).toBeNull();
    const quoted = staged(`${header}\n## Prompts\n\n> Fix it\n`);
    expect(decide(commit(quoted))).toBeNull();
  });
});
