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

export function parseInline(text: string): Inline[] {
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
      out.push({ kind: 'link', href, children: parseInline(linkText) });
    } else if (bold !== undefined) {
      flush();
      out.push({ kind: 'bold', children: parseInline(bold) });
    } else {
      flush();
      out.push({ kind: 'italic', children: parseInline(starItalic ?? underscoreItalic ?? '') });
    }
    at = match.index + whole.length;
  }
  words += text.slice(at);
  flush();
  return out;
}
