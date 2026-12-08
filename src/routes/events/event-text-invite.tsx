import { Share } from 'lucide-react';
import { useState } from 'react';
import { eventTextBody, eventTextInviteUrl, makeEventLinkInvite } from '@/lib/event-invite';
import { canShareElsewhere, copyLink } from '@/lib/share-link';
import type { ClubEvent } from '@/types/domain';

/**
 * Share event, on a private event (the owner, 2026-12-07: "a button to create
 * a text to someone through any app", "Just create the text or message, I can
 * modify it", no name or number to fill in, then "Should be the same as
 * sharing something. Open up the share panel. Call this button share event";
 * 20261207190000). A tap makes an invitation with a link of its own and opens
 * the phone's share panel with it: the organizer picks the app and the person
 * there, and can change the words. The link shows the event, private or not,
 * and lets whoever opens it join the club, once; an invite-only event then has
 * them on its list.
 */

/** Messages with the words and nobody chosen yet: iPhone and Android both read "?&body=". */
function messagesLink(words: string): string {
  return `sms:?&body=${encodeURIComponent(words)}`;
}

type Shared = 'shared' | 'cancelled' | 'refused' | 'failed';

async function openSharePanel(text: string): Promise<Shared> {
  try {
    await navigator.share({ text });
    return 'shared';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    // The tap went stale while the link was made: the next tap opens it.
    if (e instanceof DOMException && e.name === 'NotAllowedError') return 'refused';
    return 'failed';
  }
}

export function EventTextInvite({ event }: { event: ClubEvent }) {
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Made and not yet sent (the panel closed, or the phone wanted a fresh
  // tap): the next tap shares these, so no link is made for nobody.
  const [unsent, setUnsent] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // No share panel here (most computers): the words, to text or copy.
  const [byHand, setByHand] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);

  async function invitation(): Promise<string | null> {
    if (unsent) return unsent;
    setMaking(true);
    const result = await makeEventLinkInvite(event.id);
    setMaking(false);
    if (!result.ok) {
      setError(result.error);
      return null;
    }
    return eventTextBody(eventTextInviteUrl(event.id, result.token));
  }

  async function share() {
    if (making) return;
    setError(null);
    setSaid(null);
    setCopied(null);
    const words = await invitation();
    if (words === null) return;
    if (!canShareElsewhere()) {
      setByHand(words);
      return;
    }
    const outcome = await openSharePanel(words);
    if (outcome === 'shared') {
      setUnsent(null);
      setSaid('Shared. Share again to invite someone else: each gets a link of their own.');
    } else if (outcome === 'cancelled') {
      setUnsent(words);
    } else if (outcome === 'refused') {
      setUnsent(words);
      setSaid('Your invitation is ready. Tap Share event to send it.');
    } else {
      setUnsent(null);
      setByHand(words);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={making}
        onClick={() => {
          void share();
        }}
        className="mt-3 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[13px] border-[1.6px] border-emphasis bg-paper font-bold font-head text-[0.875rem] text-emphasis disabled:opacity-40"
      >
        <Share aria-hidden="true" className="h-4 w-4" />
        {making ? 'Making the invitation…' : 'Share event'}
      </button>
      <p className="mt-1.5 text-[0.78125rem] text-ink2 leading-[1.45]">
        Each link works once, so send it to one person, not a group.
      </p>
      {said ? (
        <p role="status" className="mt-1.5 text-[0.78125rem] text-ink leading-[1.45]">
          {said}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-[0.78125rem] text-destructive leading-[1.45]">
          {error}
        </p>
      ) : null}
      {byHand ? (
        <section
          aria-label="Your invitation"
          className="mt-3 overflow-hidden rounded-[14px] border border-line bg-paper p-3.5"
        >
          <p className="text-[0.8125rem] text-ink2 leading-[1.45]">
            This device has no share panel. Text it, or copy it into any app.
          </p>
          <p className="mt-2.5 whitespace-pre-wrap break-words rounded-[12px] bg-tint px-3 py-2.5 text-[0.8125rem] text-ink leading-[1.45]">
            {byHand}
          </p>
          <div className="mt-3 flex gap-2">
            <a
              href={messagesLink(byHand)}
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white"
            >
              Text it
            </a>
            <button
              type="button"
              onClick={() => {
                void copyLink(byHand).then(setCopied);
              }}
              className="min-h-[44px] flex-1 rounded-full border-[1.6px] border-emphasis bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-emphasis"
            >
              {copied ? 'Copied' : 'Copy it'}
            </button>
          </div>
          {copied === false ? (
            <p role="alert" className="mt-2 text-[0.78125rem] text-ink2 leading-[1.45]">
              Could not copy it. Select the words above and copy them instead.
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setByHand(null);
              setCopied(null);
            }}
            className="mt-3 min-h-[40px] font-bold text-[0.8125rem] text-emphasis underline underline-offset-2"
          >
            Done
          </button>
        </section>
      ) : null}
    </>
  );
}
