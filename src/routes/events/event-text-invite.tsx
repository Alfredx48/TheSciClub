import { useState } from 'react';
import { eventTextBody, eventTextInviteUrl, makeEventLinkInvite } from '@/lib/event-invite';
import { canShareElsewhere, copyLink, shareText } from '@/lib/share-link';
import type { ClubEvent } from '@/types/domain';

/**
 * Invite by text or any app, on a private event (the owner, 2026-12-07:
 * "Let's just have a button to create a text to someone through any app",
 * then "Just create the text or message, I can modify it", with no name or
 * number to fill in; 20261207190000). One tap makes a link of their own and
 * the words, and hands them to the phone's share sheet: the organizer picks
 * the app and the person there, and can change the words before sending. The
 * link shows the event, private or not, and lets whoever opens it join the
 * club, once; an invite-only event then has them on its list.
 */

/** Messages with the words and nobody chosen yet: iPhone and Android both read "?&body=". */
function messagesLink(words: string): string {
  return `sms:?&body=${encodeURIComponent(words)}`;
}

export function EventTextInvite({ event }: { event: ClubEvent }) {
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const share = canShareElsewhere();

  function send(text: string) {
    void shareText(text).then((outcome) => {
      if (outcome === 'copied' || outcome === 'failed') setCopied(outcome === 'copied');
    });
  }

  async function make() {
    if (making) return;
    setMaking(true);
    setError(null);
    setCopied(null);
    const result = await makeEventLinkInvite(event.id);
    setMaking(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const text = eventTextBody(eventTextInviteUrl(event.id, result.token));
    setWords(text);
    // Straight to the share sheet. A browser that holds the tap only briefly
    // may refuse it after the wait; Send with any app below is then one more tap.
    if (share) void shareText(text);
  }

  if (words === null) {
    return (
      <>
        <button
          type="button"
          disabled={making}
          onClick={() => {
            void make();
          }}
          className="mt-3 flex min-h-[46px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis bg-paper font-bold font-head text-[0.875rem] text-emphasis disabled:opacity-40"
        >
          {making ? 'Making the invitation…' : 'Invite by text or any app'}
        </button>
        {error ? (
          <p role="alert" className="mt-2 text-[0.78125rem] text-destructive leading-[1.45]">
            {error}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <section
      aria-label="Invite by text or any app"
      className="mt-3 overflow-hidden rounded-[14px] border border-line bg-paper p-3.5"
    >
      <p className="font-bold font-head text-[0.9375rem] text-ink">Invite by text or any app</p>
      <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
        The link shows your guest the event and lets them join the club. Each link works once, so
        make one for each person. You can change the words in the app you send it with.
      </p>
      <p className="mt-2.5 whitespace-pre-wrap break-words rounded-[12px] bg-tint px-3 py-2.5 text-[0.8125rem] text-ink leading-[1.45]">
        {words}
      </p>
      {share ? (
        <button
          type="button"
          onClick={() => {
            send(words);
          }}
          className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white"
        >
          Send with any app
        </button>
      ) : null}
      <div className="mt-2 flex gap-2">
        <a
          href={messagesLink(words)}
          className={
            share
              ? 'flex min-h-[44px] flex-1 items-center justify-center rounded-full border-[1.6px] border-emphasis bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-emphasis'
              : 'flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white'
          }
        >
          Text it
        </a>
        <button
          type="button"
          onClick={() => {
            void copyLink(words).then(setCopied);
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
      {error ? (
        <p role="alert" className="mt-2 text-[0.78125rem] text-destructive leading-[1.45]">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={making}
          onClick={() => {
            void make();
          }}
          className="min-h-[40px] font-bold text-[0.8125rem] text-emphasis underline underline-offset-2 disabled:opacity-40"
        >
          {making ? 'Making another…' : 'Invite someone else'}
        </button>
        <button
          type="button"
          onClick={() => {
            setWords(null);
            setCopied(null);
            setError(null);
          }}
          className="min-h-[40px] font-bold text-[0.8125rem] text-emphasis underline underline-offset-2"
        >
          Done
        </button>
      </div>
    </section>
  );
}
