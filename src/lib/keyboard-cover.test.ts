/**
 * Nothing held to the screen hides a box being typed in under the keyboard (the owner,
 * 2026-12-04: "add appropriate tests so we never have the keyboard popping up and covering the
 * text box").
 *
 * The app's frame ends at the keyboard (index.css, keyboard-room.ts), so whatever is inside it
 * is safe. What is held to the screen itself, `fixed` to its bottom or over all of it, is not,
 * and the share sheet's message box was under the keyboard that way. So every such element says
 * how it ends at the keyboard: `sheet-above-keyboard` or `screen-above-keyboard` in the same class
 * list, or a reason below. `pnpm check:keyboard` tries the two in a browser.
 */

import { describe, expect, it } from 'vitest';

/** Every screen's source, by its path under src/. */
const SOURCES = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).map(([file, source]) => [file.replace(/^\.\.\//, ''), source]),
);

/** Held to the screen without either, and why that is fine. */
const EXCUSED: Record<string, string> = {
  // A tip for a new member covers the screen until it is closed, before anything is typed.
  'components/app-intro.tsx': 'nothing is typed while it is up',
  // Only in a development build.
  'components/debug-panel-view.tsx': 'development only',
};

/** Each opening tag's className and whether it closes itself (a backdrop holds nothing). */
function tags(source: string): { line: number; className: string; empty: boolean }[] {
  const found: { line: number; className: string; empty: boolean }[] = [];
  const opening = /<[A-Za-z][\w.]*\b/g;
  for (let match = opening.exec(source); match; match = opening.exec(source)) {
    let i = match.index + match[0].length;
    let depth = 0;
    let quote: string | null = null;
    for (; i < source.length; i++) {
      const c = source[i];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '/' && source[i + 1] === '/') {
        // A comment's apostrophe ("doesn't") is not a quote.
        i = source.indexOf('\n', i);
      } else if (c === '/' && source[i + 1] === '*') {
        i = source.indexOf('*/', i) + 1;
      } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const tag = source.slice(match.index, i + 1);
    const className = /className=(\{[\s\S]*\}|"[^"]*")/.exec(tag)?.[1];
    if (!className) continue;
    found.push({
      line: source.slice(0, match.index).split('\n').length,
      className,
      empty: tag.endsWith('/>'),
    });
  }
  return found;
}

const words = (text: string) => text.split(/[\s'"`{}(),?:]+/).filter(Boolean);

/** The class lists of a className: each branch of a choice on its own, else all of it. */
function classLists(className: string): string[][] {
  const literals = [...className.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? '',
  );
  const choice = /\?[^?]*:/.test(className.replace(/\?\./g, ''));
  return choice ? literals.map(words) : [literals.flatMap(words)];
}

function uncovered(): string[] {
  const problems: string[] = [];
  expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  for (const [name, source] of Object.entries(SOURCES)) {
    if (name in EXCUSED) continue;
    for (const { line, className, empty } of tags(source)) {
      if (empty) continue;
      for (const list of classLists(className)) {
        if (!list.includes('fixed')) continue;
        const atBottom = list.includes('bottom-0') || list.includes('inset-0');
        if (!atBottom) continue;
        if (list.includes('sheet-above-keyboard') || list.includes('screen-above-keyboard'))
          continue;
        problems.push(`${name}:${String(line)}`);
      }
    }
  }
  return problems;
}

describe('what is held to the screen', () => {
  it('ends at the keyboard, every sheet and whole screen', () => {
    expect(uncovered()).toEqual([]);
  });

  it('is found by this check, as the share sheet was before (2026-12-04)', () => {
    const before =
      '<div ref={dialog} role="dialog" className="fixed inset-x-0 bottom-0 z-[81] max-h-[88dvh] rounded-t-3xl">';
    const lists = tags(before).flatMap((t) => classLists(t.className));
    expect(lists.some((l) => l.includes('fixed') && l.includes('bottom-0'))).toBe(true);
    expect(lists.some((l) => l.includes('sheet-above-keyboard'))).toBe(false);
  });
});
