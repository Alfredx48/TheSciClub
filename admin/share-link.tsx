import { Share2 } from 'lucide-react';
import { useState } from 'react';

/**
 * A link to one thing on this site, to send in a chat (the owner, 2026-12-03, for a change;
 * 2026-12-14, for app feedback too). A phone offers its share sheet; a computer copies the
 * link, to paste where it is wanted.
 */
export function ShareLink({
  url,
  title,
  label,
  byHandClassName = '',
  look = 'font-semibold text-ink2',
  word = 'share',
  saidClassName = '',
}: {
  url: string;
  title: string;
  label: string;
  /** Added to the copy-by-hand box, for where it sits (a line of its own in a row). */
  byHandClassName?: string;
  /** Its weight and colour, to match the links beside it. */
  look?: string;
  /** The word on it: "share" in the change log's grey line, "Share" beside other links. */
  word?: string;
  /** Added to "Link copied": in a row of links, before Share, so Share stays under the pointer. */
  saidClassName?: string;
}) {
  // Copied, or the link to copy by hand where copying was refused.
  const [said, setSaid] = useState<'copied' | 'by-hand' | null>(null);
  const share = async () => {
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (touch && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch (thrown) {
        // Closing the sheet is a choice, not a failure; anything else falls back to copying.
        if (thrown instanceof DOMException && thrown.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setSaid('copied');
    } catch {
      // Copying refused (an older browser, or one that asks first).
      setSaid('by-hand');
    }
  };
  return (
    <>
      {/* As tall as a finger needs on a phone, without making the grey line taller. */}
      <button
        type="button"
        onClick={() => {
          void share();
        }}
        aria-label={label}
        className={`-my-3 inline-flex min-h-11 items-center gap-1 px-1.5 align-middle underline underline-offset-2 md:-my-1 md:min-h-6 ${look}`}
      >
        <Share2 aria-hidden="true" className="h-3.5 w-3.5" />
        {word}
      </button>
      <span role="status" className={saidClassName}>
        {said === 'copied' ? ' Link copied' : ''}
      </span>
      {said === 'by-hand' ? (
        <label className={`mt-1.5 block text-[0.75rem] text-ink2 ${byHandClassName}`}>
          Copy this link:
          <input
            readOnly
            value={url}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
            className="mt-0.5 block min-h-11 w-full rounded-[8px] border border-line bg-paper px-2 text-[1rem] text-ink md:min-h-8 md:text-[0.8125rem]"
          />
        </label>
      ) : null}
    </>
  );
}
