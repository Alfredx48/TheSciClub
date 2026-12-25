/**
 * The small Markdown of lib/markdown.ts, read into blocks. Apart from it because the public wiki
 * (wiki/rich-text.tsx) reads the same, and must not load what finds a post's @names.
 */

const HEADING = /^(#{1,3})\s+(.+)$/;
const BULLET = /^\s*[-*•]\s+(.+)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.+)$/;
const QUOTE = /^\s*>\s?(.*)$/;
/** A photograph, alone on its line. */
export const PHOTO = /^\s*!\[[^\]\n]*\]\(([^)\s]+)\)\s*$/;

/** Inline pieces: words, or a mark around more pieces. */
export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bold' | 'italic'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] };

export type Block =
  /** Lines joined by line breaks. */
  | { kind: 'paragraph'; lines: Inline[][] }
  | { kind: 'heading'; content: Inline[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'photo'; path: string };

/** The text's blocks, as every reader of it sees them. */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list = null as { ordered: boolean; start: number; items: string[] } | null;
  let quote: string[] | null = null;

  const closeParagraph = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', lines: paragraph.map(parseInline) });
    paragraph = [];
  };
  const closeList = () => {
    if (list) {
      blocks.push({
        kind: 'list',
        ordered: list.ordered,
        start: list.start,
        items: list.items.map(parseInline),
      });
    }
    list = null;
  };
  const closeQuote = () => {
    if (quote) blocks.push({ kind: 'quote', blocks: parseBlocks(quote.join('\n')) });
    quote = null;
  };
  const closeAll = () => {
    closeParagraph();
    closeList();
    closeQuote();
  };

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const quoted = QUOTE.exec(line);
    if (quoted) {
      closeParagraph();
      closeList();
      quote ??= [];
      quote.push(quoted[1] ?? '');
      continue;
    }
    closeQuote();
    if (!line.trim()) {
      closeAll();
      continue;
    }
    const photo = PHOTO.exec(line);
    if (photo?.[1]) {
      closeAll();
      blocks.push({ kind: 'photo', path: photo[1] });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading?.[2]) {
      closeAll();
      blocks.push({ kind: 'heading', content: parseInline(heading[2]) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet?.[1] ?? numbered?.[2];
    if (item) {
      const ordered = !bullet;
      closeParagraph();
      if (list && list.ordered !== ordered) closeList();
      list ??= { ordered, start: Number(numbered?.[1] ?? 1), items: [] };
      list.items.push(item);
      continue;
    }
    closeList();
    paragraph.push(line);
  }
  closeAll();
  return blocks;
}

/**
 * A backslash before a mark (\* \_ \[ \# …), bold (**…**), italic (*…* or
 * _…_) and links ([words](address)). Markers must hug their words, so
 * "2 * 3 * 4" and snake_case_words stay as typed.
 */
const INLINE =
  /\\([\\`*_{}[\]()#+\-.!>•])|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])|(?<![\w_])_(?=\S)(.+?)(?<=\S)_(?![\w_])/g;

/** An address of the web, its https:// written or not: "example.org/a", never "rooms/a.jpg". */
const WEB = /^(?:https?:\/\/\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?)$/i;
const withScheme = (address: string) =>
  WEB.test(address) && !/^https?:/i.test(address) ? `https://${address}` : address;

/** A line's pieces, with the marks a paste left as characters read as marks (`mended`). */
export function parseInline(text: string): Inline[] {
  return mended(readInline(text));
}

function readInline(text: string): Inline[] {
  const out: Inline[] = [];
  let words = '';
  const flush = () => {
    if (words) out.push({ kind: 'text', text: words });
    words = '';
  };
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    words += text.slice(at, match.index);
    const [whole, escaped, linkText, href, bold, starItalic, underscoreItalic] = match;
    if (escaped !== undefined) {
      words += escaped;
    } else if (linkText !== undefined && href !== undefined) {
      flush();
      out.push({ kind: 'link', href: withScheme(href), children: readInline(linkText) });
    } else if (bold !== undefined) {
      flush();
      out.push({ kind: 'bold', children: readInline(bold) });
    } else {
      flush();
      out.push({ kind: 'italic', children: readInline(starItalic ?? underscoreItalic ?? '') });
    }
    at = match.index + whole.length;
  }
  words += text.slice(at);
  flush();
  return out;
}

/** Some words and every mark on them: the pieces of a line, laid flat. */
interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  href: string | null;
}

/** A link's Markdown still there as characters, after its line was read. */
const TYPED_LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/**
 * Markdown pasted into the post editor was saved as characters, a backslash before each mark and
 * its addresses made links of their own, so a comment read "**[example.org](example.org) and…**"
 * (found 2026-12-25). Nobody means to show that, so `[words](web address)` is a link however it
 * was saved, and in a line with a link, words between two left-over `**` are bold. Any other
 * line stays exactly as it was read.
 */
function mended(pieces: Inline[]): Inline[] {
  let runs = flat(pieces, { bold: false, italic: false, href: null });
  let changed = false;

  const typed = [...joined(runs).matchAll(TYPED_LINK)].filter((match) => WEB.test(match[2] ?? ''));
  // From the last, so the places of those before it hold.
  for (const match of typed.reverse()) {
    const [whole, words = '', address = ''] = match;
    const start = match.index;
    const href = withScheme(address);
    runs = [
      ...cut(runs, 0, start),
      ...cut(runs, start + 1, start + 1 + words.length).map((run) => ({ ...run, href })),
      ...cut(runs, start + whole.length),
    ];
    changed = true;
  }

  if (runs.some((run) => run.href)) {
    const stars = [...joined(runs).matchAll(/(?<!\*)\*\*(?!\*)/g)].map((match) => match.index);
    for (let i = (stars.length >> 1) * 2 - 2; i >= 0; i -= 2) {
      const open = stars[i] ?? 0;
      const close = stars[i + 1] ?? 0;
      runs = [
        ...cut(runs, 0, open),
        ...cut(runs, open + 2, close).map((run) => ({ ...run, bold: true })),
        ...cut(runs, close + 2),
      ];
      changed = true;
    }
  }
  return changed ? nested(runs) : pieces;
}

const joined = (runs: Run[]) => runs.map((run) => run.text).join('');

function flat(pieces: Inline[], marks: Omit<Run, 'text'>): Run[] {
  return pieces.flatMap((piece): Run[] => {
    if (piece.kind === 'text') return [{ ...marks, text: piece.text }];
    if (piece.kind === 'link') return flat(piece.children, { ...marks, href: piece.href });
    return flat(piece.children, { ...marks, [piece.kind]: true });
  });
}

/** The runs between two places in their joined words. */
function cut(runs: Run[], from: number, to = Number.POSITIVE_INFINITY): Run[] {
  let at = 0;
  return runs.flatMap((run) => {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    at += run.text.length;
    return text ? [{ ...run, text }] : [];
  });
}

/** Flat runs as pieces again: a link around bold around italic, neighbours alike in one. */
function nested(runs: Run[]): Inline[] {
  const group = (
    of: Run[],
    key: (run: Run) => string | boolean | null,
    make: (group: Run[], first: Run) => Inline[],
  ): Inline[] => {
    const groups: Run[][] = [];
    for (const run of of) {
      const last = groups.at(-1);
      if (last?.[0] && key(last[0]) === key(run)) last.push(run);
      else groups.push([run]);
    }
    return groups.flatMap((one) => (one[0] ? make(one, one[0]) : []));
  };
  const italics = (of: Run[]) =>
    group(
      of,
      (run) => run.italic,
      (one, { italic }) => {
        const words: Inline[] = [{ kind: 'text', text: joined(one) }];
        return italic ? [{ kind: 'italic', children: words }] : words;
      },
    );
  const bolds = (of: Run[]) =>
    group(
      of,
      (run) => run.bold,
      (one, { bold }) => (bold ? [{ kind: 'bold', children: italics(one) }] : italics(one)),
    );
  return group(
    runs,
    (run) => run.href,
    (one, { href }) => (href ? [{ kind: 'link', href, children: bolds(one) }] : bolds(one)),
  );
}

/** Whether words copied as plain text hold a Markdown link, so were Markdown where they came from. */
export function hasTypedLink(text: string): boolean {
  return [...text.matchAll(TYPED_LINK)].some((match) => WEB.test(match[2] ?? ''));
}
