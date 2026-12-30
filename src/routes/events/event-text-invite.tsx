import { Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { eventTextBody, eventTextInviteUrl, makeEventLinkInvite } from '@/lib/event-invite';
import { usePauseTrialReplay } from '@/lib/posthog';
import { canShareElsewhere, copyLink } from '@/lib/share-link';
import type { ClubEvent } from '@/types/domain';

/**
 * Share, at the top of an invite-only event, for whoever may invite to it
 * (the owner, 2026-12-07: "a button to create a text to someone through any
 * app", "Just create the text or message, I can modify it", no name or number
 * to fill in, "Should be the same as sharing something. Open up the share
 * panel"; 2026-12-08: "Might be simpler to just have a share button on the
 * top right of the invite only event. Just like we have it for other
 * events"; 20261207190000). It sits where other events have Share
 * (share-event.tsx) and looks the same, but an invite-only event has no link
 * anybody may open, so a tap makes an invitation with a link of its own and
 * opens the phone's share panel with it: the organizer picks the app and the
 * person there, and can change the words. The link shows the event and lets
 * whoever opens it answer or join the club, once.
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

const SAID_MS = 4000;

export function ShareInviteButton({ event }: { event: ClubEvent }) {
  const [making, setMaking] = useState(false);
  // Made and not yet sent (the panel closed, or the phone wanted a fresh
  // tap): the next tap shares these, so no link is made for nobody.
  const [unsent, setUnsent] = useState<string | null>(null);
  const [said, setSaid] = useState<{ words: string; error: boolean } | null>(null);
  // No share panel here (most computers): the words, to text or copy.
  const [byHand, setByHand] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  // The words hold an invitation link: never in a recording.
  usePauseTrialReplay(byHand !== null);

  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => {
      setSaid(null);
    }, SAID_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [said]);

  async function invitation(): Promise<string | null> {
    if (unsent) return unsent;
    setMaking(true);
    const result = await makeEventLinkInvite(event.id);
    setMaking(false);
    if (!result.ok) {
      setSaid({ words: result.error, error: true });
      return null;
    }
    return eventTextBody(eventTextInviteUrl(event.id, result.token));
  }

  async function share() {
    if (making) return;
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
      setSaid({ words: 'Shared. Each person gets a link of their own.', error: false });
    } else if (outcome === 'cancelled') {
      setUnsent(words);
    } else if (outcome === 'refused') {
      setUnsent(words);
      setSaid({ words: 'Your invitation is ready. Tap Share to send it.', error: false });
    } else {
      setUnsent(null);
      setByHand(words);
    }
  }

  return (
    <>
      <button
        type="button"
        data-trial-control="share"
        aria-label="Share this event"
        aria-busy={making}
        disabled={making}
        onClick={() => {
          void share();
        }}
        className="-mt-2.5 -mr-2 inline-flex min-h-11 flex-none items-center gap-1.5 rounded-full px-3 text-[#B9CADF] text-[0.8125rem] hover:bg-white/10 disabled:opacity-60"
      >
        <Send aria-hidden="true" className="h-[14px] w-[14px]" />
        {making ? 'Making…' : 'Share'}
      </button>
      {said
        ? createPortal(
            <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[80] flex justify-center px-4">
              <span
                role={said.error ? 'alert' : 'status'}
                className={`rounded-full px-4 py-2 font-bold text-[0.875rem] text-white shadow-[0_6px_18px_rgba(10,20,35,.35)] ${said.error ? 'bg-destructive' : 'bg-action'}`}
              >
                {said.words}
              </span>
            </div>,
            document.body,
          )
        : null}
      {byHand
        ? createPortal(
            <div className="screen-above-keyboard fixed inset-0 z-[90] flex items-end justify-center bg-black/40 sm:items-center">
              <section
                role="dialog"
                aria-modal="true"
                aria-label="Your invitation"
                className="w-full max-w-[460px] rounded-t-[20px] bg-paper px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-[20px]"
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
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
