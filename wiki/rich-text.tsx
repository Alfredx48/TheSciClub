import type { ReactNode } from 'react';
import { type Block, type Inline, parseBlocks } from '@/lib/markdown-blocks';
import { type SentPhoto, textSentOf } from './sent';
import { LINK } from './shell';

/** Addresses people sent are opened only when they are of the web. */
export const isWebAddress = (href: string) => /^https?:\/\/[^\s]+$/i.test(href);

/** The form sends these three as HTML writes them. React escapes them again. */
const DECODED: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const decoded = (words: string) => words.replace(/&(?:lt|gt|amp);/g, (one) => DECODED[one] ?? one);

const inline = (pieces: readonly Inline[]): ReactNode[] =>
  pieces.map((piece, n) => {
    switch (piece.kind) {
      case 'text':
        return decoded(piece.text);
      case 'bold':
        // biome-ignore lint/suspicious/noArrayIndexKey: the words do not change
        return <strong key={n}>{inline(piece.children)}</strong>;
      case 'italic':
        // biome-ignore lint/suspicious/noArrayIndexKey: the words do not change
        return <em key={n}>{inline(piece.children)}</em>;
      default: {
        const href = decoded(piece.href);
        return isWebAddress(href) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the words do not change
          <a key={n} href={href} rel="nofollow ugc" className={LINK}>
            {inline(piece.children)}
          </a>
        ) : (
          inline(piece.children)
        );
      }
    }
  });

/** Whose a photo is, linked to the page it was found on, or else to the site it names. */
export function Credit({
  from,
  page = /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(from) ? `https://${from}` : undefined,
}: {
  from: string;
  page?: string | undefined;
}) {
  return (
    <>
      {'Photo: '}
      {page ? (
        <a href={page} className="underline underline-offset-2">
          {from}
        </a>
      ) : (
        from
      )}
    </>
  );
}

/** What is said under a photo: what it shows, and who took it. */
export function Caption({
  description,
  credit,
  page,
}: {
  description?: string | undefined;
  credit?: string | undefined;
  page?: string | undefined;
}) {
  if (!description && !credit) return null;
  return (
    <>
      {description && <span className="block text-ink">{description}</span>}
      {credit && <Credit from={credit} page={page} />}
    </>
  );
}

function OneBlock({ block, photos }: { block: Block; photos: readonly SentPhoto[] }) {
  switch (block.kind) {
    case 'heading':
      return (
        <h3 className="mt-3 font-bold text-[1.25rem] leading-snug">{inline(block.content)}</h3>
      );
    case 'paragraph':
      return (
        <p className="whitespace-pre-line">
          {block.lines.flatMap((line, n) => [n > 0 && '\n', ...inline(line)])}
        </p>
      );
    case 'list': {
      const items = block.items.map((item, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the words do not change
        <li key={n}>{inline(item)}</li>
      ));
      return block.ordered ? (
        <ol start={block.start} className="list-decimal space-y-1 pl-6">
          {items}
        </ol>
      ) : (
        <ul className="list-disc space-y-1 pl-6">{items}</ul>
      );
    }
    case 'quote':
      return (
        <div className="border-line border-l-4 pl-4">
          <Blocks blocks={block.blocks} photos={photos} />
        </div>
      );
    default: {
      const photo = photos.find(({ id }) => id && block.path === `photo:${id}`);
      return photo ? (
        <figure className="my-2">
          <img
            src={photo.src}
            alt={photo.description ?? ''}
            width={photo.width}
            height={photo.height}
            loading="lazy"
            className="h-auto max-h-[28rem] w-auto max-w-full rounded-2xl bg-tint"
          />
          <figcaption className="mt-1.5 text-[0.9375rem] text-ink2">
            <Caption {...photo} />
          </figcaption>
        </figure>
      ) : null;
    }
  }
}

function Blocks({ blocks, photos }: { blocks: readonly Block[]; photos: readonly SentPhoto[] }) {
  // biome-ignore lint/suspicious/noArrayIndexKey: the words do not change
  return blocks.map((block, n) => <OneBlock key={n} block={block} photos={photos} />);
}

/** Words somebody sent, with headings, lists, links and their own pictures. Never as HTML. */
export function RichText({ text, photos }: { text: string; photos: readonly SentPhoto[] }) {
  return (
    <div className="mt-3 grid max-w-[44rem] gap-3 text-[1.0625rem]">
      <Blocks blocks={parseBlocks(text)} photos={photos} />
    </div>
  );
}

/** What it is: as somebody sent it through the form, with headings and pictures, or else the wiki's own words. */
export function About({
  of,
  words,
  className = '',
}: {
  /** Its key in data/sent.json. */
  of: string;
  words: string | undefined;
  className?: string;
}) {
  const { text, photos } = textSentOf(of);
  if (text) return <RichText text={text} photos={photos} />;
  return words ? <p className={className}>{words}</p> : null;
}
