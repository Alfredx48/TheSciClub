// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  databaseCalls,
  entryCalls,
  pacificDay,
  parseEntry,
  sizeOf,
  surfaceOf,
  testsAdded,
  weekOf,
} from './changes-lib.mjs';

// The change log sorts releases into Pacific days and Monday-to-Sunday weeks; the release
// tags are in UTC, where an evening release is already the next day.
describe('the change log', () => {
  it('puts a release in the Pacific day and week it went out in', () => {
    // Sunday 22 November, 11:01 PM Pacific: Monday already in UTC.
    expect(pacificDay('2026-11-23T07:01:00Z')).toBe('2026-11-22');
    expect(weekOf('2026-11-22')).toBe('2026-11-16');
    // An hour later it is Monday, and a new week.
    expect(pacificDay('2026-11-23T08:01:00Z')).toBe('2026-11-23');
    expect(weekOf('2026-11-23')).toBe('2026-11-23');
    // Across a month's end, and a year's.
    expect(weekOf('2026-12-02')).toBe('2026-11-30');
    expect(weekOf('2027-01-01')).toBe('2026-12-28');
  });

  it('names the part of the club a change touched, by its files and then its first line', () => {
    const chat = ['src/routes/chat/thread-page.tsx', 'src/routes/chat/thread-page.test.tsx'];
    expect(surfaceOf(chat)).toBe('Chat');
    // A part members see comes before the shared code beside it, however many files.
    expect(surfaceOf(['src/components/a.tsx', 'src/components/b.tsx', ...chat.slice(0, 1)])).toBe(
      'Chat',
    );
    // A database change says no part: its first line does.
    const migration = ['supabase/migrations/20261119120000_a_boost_counts_as_a_new_reply.sql'];
    expect(surfaceOf(migration, 'A boost counts as a new reply would')).toBe('Chat');
    expect(surfaceOf(migration, 'Tidy the indexes')).toBe('Other');
    expect(surfaceOf(['.github/workflows/site.yml'], 'Deploy from an Action')).toBe(
      'Behind the scenes',
    );
    // Its own entry does not make a change an Admin one.
    expect(surfaceOf([...chat, 'admin/changes/entries/2026-11-25-chat.md'])).toBe('Chat');
  });

  it('reads an entry: its title, part, summary and screenshots', () => {
    const entry = parseEntry(
      [
        '---',
        'title: Chat scrolls to the message you just sent',
        'surface: chat',
        'for: Chat scrolls down to a message just sent (the owner, 2026-11-25)',
        'ux: Large',
        '---',
        'Sending a message scrolls down to it.',
        'Before, you had to tap New messages.',
        '',
        '![Before](shots/2026-11-25-chat-before.jpg)',
        '![After](shots/2026-11-25-chat-after.jpg)',
        '![Elsewhere](../../secret.png)',
        '',
        '## Prompts',
        '',
        '> Every time I type a message I have to scroll.',
        '>',
        '> Just auto scroll.',
        '',
        'Claude: asked whether to follow your own messages too,',
        'or only to make the arrow bigger.',
        '',
        '> Yes, fix it',
        'A note that is no quote.',
        '> ![A picture](shots/typed.jpg) > and a quote mark inside',
      ].join('\n'),
    );
    // What was typed: a quote each, a blank line between two, and none of it summary or shot.
    expect(entry?.prompts).toEqual([
      'Every time I type a message I have to scroll.\n\nJust auto scroll.',
      'Yes, fix it',
      '![A picture](shots/typed.jpg) > and a quote mark inside',
    ]);
    // The whole thread: what Claude answered in between is a turn of its own, and no prompt.
    expect(entry?.thread.map((turn) => turn.by)).toEqual(['person', 'claude', 'person', 'person']);
    expect(entry?.thread[1].text).toBe(
      'asked whether to follow your own messages too,\nor only to make the arrow bigger.',
    );
    expect(entry?.summary).not.toContain('scroll.\n');
    expect(entry?.summary).not.toContain('Yes, fix it');
    expect(entry).toMatchObject({
      title: 'Chat scrolls to the message you just sent',
      surface: 'Chat',
      // Written after its change went out: it names that change's commit.
      for: 'Chat scrolls down to a message just sent (the owner, 2026-11-25)',
      shots: [
        { label: 'Before', file: '2026-11-25-chat-before.jpg' },
        { label: 'After', file: '2026-11-25-chat-after.jpg' },
      ],
    });
    expect(entry?.summary).toContain('Sending a message scrolls down to it. Before, you had');
    // A UX change says how big it is for whoever uses the screen; "yes" is one of no size said,
    // and a word that is no size does not make it one.
    expect(entry).toMatchObject({ ux: true, uxSize: 'large' });
    const said = (ux) => parseEntry(`---\ntitle: T\nux: ${ux}\n---\nWords.`);
    expect(said('yes')).toMatchObject({ ux: true, uxSize: null });
    expect(said('enormous')).toMatchObject({ ux: false, uxSize: null });
    expect(parseEntry('No front matter.')).toBeNull();
  });

  it('sizes a change by its code, not its tests or notes, and counts the tests it added', () => {
    const size = sizeOf(
      [
        { path: 'src/routes/events/post-to-home.tsx', plus: 200, minus: 10 },
        { path: 'src/routes/home/topic-card.tsx', plus: 12, minus: 4 },
        { path: 'src/routes/events/post-to-home.test.tsx', plus: 75, minus: 0 },
        { path: 'admin/changes/entries/2026-11-25-event-on-home.md', plus: 9, minus: 0 },
        { path: 'admin/changes/shots/a.jpg', plus: null, minus: null },
        { path: 'pnpm-lock.yaml', plus: 400, minus: 300 },
      ],
      'Events',
    );
    expect(size).toEqual({ lines: 226, surfaces: ['Home', 'Events'] });

    const patch = [
      'diff --git a/src/a.test.ts b/src/a.test.ts',
      '--- a/src/a.test.ts',
      '+++ b/src/a.test.ts',
      '@@ -3 +3,2 @@',
      "-  it('was called this', () => {",
      "+  it('is called this', () => {",
      "+  it.each([1, 2])('and this %i', () => {",
      // A removed line that reads like a file's name, and is not one.
      '--- not a header',
      'diff --git a/src/b.test.tsx b/src/b.test.tsx',
      'deleted file mode 100644',
      '--- a/src/b.test.tsx',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      "-test('gone', () => {",
      'diff --git a/supabase/tests/new-probe.sql b/supabase/tests/new-probe.sql',
      '--- /dev/null',
      '+++ b/supabase/tests/new-probe.sql',
      '@@ -0,0 +1,2 @@',
      '+begin;',
      "+select it('is not a Vitest case');",
    ].join('\n');
    // Renamed: neither. it.each: one. The deleted file's: one less. The new probe: one.
    expect(testsAdded(patch)).toBe(1);
  });
});

// The owner, 2026-12-03: estimate a change's database load before it is released. A second read
// beside an existing one (events_to_ask beside events, 2026-12-01) runs when that one does.
describe('a change’s database calls', () => {
  it('finds calls added, taken out and rewritten, with their neighbours and loops', () => {
    const files = {
      'src/lib/events.ts': [
        "const read = (table: 'events' | 'events_to_ask') => supabase.from(table);",
        "const [guest, asking] = await Promise.all([read('events'), read('events_to_ask')]);",
        'for (const id of ids) {',
        "  await supabase.rpc('event_seen', { id });",
        '}',
      ],
      'src/lib/kept-reads.ts': ['const QUIET = [', "  'events_to_ask',", '];'],
      'src/lib/old.ts': ["supabase.rpc('still_here');"],
    };
    const diff = [
      'diff --git a/src/lib/events.ts b/src/lib/events.ts',
      '--- a/src/lib/events.ts',
      '+++ b/src/lib/events.ts',
      '@@ -1,0 +2,1 @@',
      "+const [guest, asking] = await Promise.all([read('events'), read('events_to_ask')]);",
      '@@ -3,0 +4,1 @@',
      "+  await supabase.rpc('event_seen', { id });",
      "-  await supabase.rpc('old_count');",
      'diff --git a/src/lib/kept-reads.ts b/src/lib/kept-reads.ts',
      '--- a/src/lib/kept-reads.ts',
      '+++ b/src/lib/kept-reads.ts',
      '@@ -1,0 +2,1 @@',
      "+  'events_to_ask',",
      'diff --git a/src/lib/old.ts b/src/lib/old.ts',
      '--- a/src/lib/old.ts',
      '+++ b/src/lib/old.ts',
      '@@ -1,1 +1,0 @@',
      "-supabase.rpc('still_here');",
      // 2026-12-08: a deleted file's calls were not listed as taken out.
      'diff --git a/src/lib/here.ts b/src/lib/here.ts',
      '--- a/src/lib/here.ts',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      "-await supabase.rpc('note_here');",
    ].join('\n');
    const sql = [
      'create view public.events_to_ask as select 1;\n' +
        'create or replace function public.home_feed() returns int as $$ select 1 $$;\n' +
        'create function private.helper() returns int as $$ select 1 $$;\n' +
        '-- create function public.commented_out()',
    ];
    const calls = databaseCalls(diff, sql, (path) => files[path] ?? []);
    const by = Object.fromEntries(calls.map((c) => [c.endpoint, c]));

    // Read through a variable: found by the name its own migration creates, beside events.
    expect(by['table:events_to_ask']).toMatchObject({ kind: 'added', at: 'src/lib/events.ts:2' });
    expect(by['table:events_to_ask'].near).toContain('events');
    expect(by['table:events_to_ask'].near).not.toContain('events_to_ask');
    expect(by['rpc:event_seen']).toMatchObject({ kind: 'added', perItem: true });
    // Gone from its file; one still made elsewhere in the file was only moved.
    expect(by['rpc:old_count']).toMatchObject({ kind: 'removed' });
    expect(by['rpc:still_here']).toMatchObject({ kind: 'touched' });
    expect(by['rpc:note_here']).toMatchObject({ kind: 'removed', at: 'src/lib/here.ts' });
    // Replaced in public; another schema's function and a comment are not calls.
    expect(by['rpc:home_feed']).toMatchObject({ kind: 'rewritten' });
    expect(by['rpc:helper']).toBeUndefined();
    expect(by['rpc:commented_out']).toBeUndefined();
  });

  // 2026-12-07: Me's five reads moved from its page into one fallback read as +961 a day.
  it('counts a call moved to another file, or edited in place, as no new call', () => {
    const files = {
      'src/routes/me/page.tsx': ['const summary = useMeSummary();'],
      'src/lib/me-summary.ts': [
        "const { data } = await supabase.rpc('my_me_summary');",
        "if (missing) await supabase.rpc('my_invited_by');",
        "await supabase.rpc('i_am_partner', { at });",
        "for (const id of ids) await supabase.rpc('my_organizations', { id });",
        'async function loadLegacySummary() {',
        "  await supabase.rpc('i_can_connect');",
        '}',
      ],
    };
    const diff = [
      'diff --git a/src/routes/me/page.tsx b/src/routes/me/page.tsx',
      '--- a/src/routes/me/page.tsx',
      '+++ b/src/routes/me/page.tsx',
      '@@ -1,3 +1,1 @@',
      "-const inviter = await supabase.rpc('my_invited_by');",
      "-const orgs = await supabase.rpc('my_organizations');",
      "-const partner = await supabase.rpc('i_am_partner');",
      '+const summary = useMeSummary();',
      'diff --git a/src/lib/me-summary.ts b/src/lib/me-summary.ts',
      '--- a/src/lib/me-summary.ts',
      '+++ b/src/lib/me-summary.ts',
      '@@ -0,0 +1,4 @@',
      "+const { data } = await supabase.rpc('my_me_summary');",
      "+if (missing) await supabase.rpc('my_invited_by');",
      "+await supabase.rpc('i_am_partner', { at });",
      "+for (const id of ids) await supabase.rpc('my_organizations', { id });",
      '@@ -0,0 +6,1 @@',
      "+  await supabase.rpc('i_can_connect');",
    ].join('\n');
    const by = Object.fromEntries(
      databaseCalls(diff, [], (path) => files[path] ?? []).map((c) => [c.endpoint, c]),
    );

    expect(by['rpc:my_me_summary']).toMatchObject({ kind: 'added' });
    // Moved, not new: as many places make it as before.
    expect(by['rpc:my_invited_by']).toMatchObject({ kind: 'touched' });
    expect(by['rpc:i_am_partner']).toMatchObject({ kind: 'touched' });
    // Moved into a loop: now once for each item.
    expect(by['rpc:my_organizations']).toMatchObject({ kind: 'added', perItem: true });
    // Made only while the database lacks the newer function: listed, not guessed at.
    expect(by['rpc:i_can_connect']).toMatchObject({ kind: 'fallback' });
  });

  // 2026-12-14: load estimates added what a change brought in and never took off what it
  // replaced: reads left only as a fallback, and calls swapped out in code the diff cannot show.
  it('lists the calls a change took away: off the main path, touched, or replaced per its entry', () => {
    const files = {
      'src/lib/me.ts': [
        "const { data } = await supabase.rpc('my_me_summary');",
        'if (error?.code === "PGRST202") {',
        "  await supabase.rpc('my_invited_by');",
        '}',
      ],
      'src/lib/chat.ts': ["await supabase.rpc('chat_my_threads');"],
    };
    const diff = [
      'diff --git a/src/lib/me.ts b/src/lib/me.ts',
      '--- a/src/lib/me.ts',
      '+++ b/src/lib/me.ts',
      '@@ -1,2 +1,4 @@',
      "-await supabase.rpc('my_invited_by');",
      "-await supabase.rpc('chat_my_threads');",
      "+const { data } = await supabase.rpc('my_me_summary');",
      '+if (error?.code === "PGRST202") {',
      "+  await supabase.rpc('my_invited_by');",
      '+}',
      'diff --git a/src/lib/chat.ts b/src/lib/chat.ts',
      '--- a/src/lib/chat.ts',
      '+++ b/src/lib/chat.ts',
      '@@ -0,0 +1,1 @@',
      "+await supabase.rpc('chat_my_threads');",
    ].join('\n');
    const code = databaseCalls(diff, [], (path) => files[path] ?? []);
    const by = Object.fromEntries(code.map((c) => [c.endpoint, c]));
    // Taken off the main path: it stops once the migration is applied.
    expect(by['rpc:my_invited_by']).toMatchObject({ kind: 'fallback', replaced: true });
    // Moved, still made: measured once released, not guessed at.
    expect(by['rpc:chat_my_threads']).toMatchObject({ kind: 'touched' });

    const entry = parseEntry(
      '---\ntitle: Me in one read\nreplaces: chat_my_threads, `table:chat_posts`\n---\nWords.\n',
    );
    expect(entry.replaces).toEqual(['rpc:chat_my_threads', 'table:chat_posts']);
    const all = Object.fromEntries(
      entryCalls(code, entry.replaces).map((c) => [c.endpoint, c.kind]),
    );
    expect(all).toMatchObject({
      'rpc:chat_my_threads': 'replaced',
      'table:chat_posts': 'replaced',
      'rpc:my_me_summary': 'added',
    });
  });
});
