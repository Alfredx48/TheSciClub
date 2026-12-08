import { useId, useState } from 'react';
import { useAccount } from '@/lib/account';
import {
  type EventTextOutcome,
  eventTextBody,
  eventTextInviteUrl,
  textEventInvite,
} from '@/lib/event-invite';
import { formatPhoneInput, isCompletePhone } from '@/lib/phone';
import { copyLink } from '@/lib/share-link';
import { siteOrigin } from '@/lib/site-origin';
import { textInviteLink } from '@/lib/text-invites';
import type { ClubEvent } from '@/types/domain';
import { eventWhen } from '../../../supabase/functions/send-invite/compose';

/**
 * Invite by text, on a private event (the owner, 2026-12-07; 20261207150000):
 * a name and a mobile number, then the organizer texts the invitation from
 * their own phone, as Invites' By text does. Somebody outside the club gets a
 * link of their own that shows them the event, private or not, and lets them
 * join with that number and no code. A member is put on an invite-only
 * event's list and told in the club; their text opens the event in the app.
 */

const SAID: Record<EventTextOutcome, string> = {
  added:
    'Not in the club yet: their link shows them the event, and they are on the list once they join with it.',
  member_invited: 'Already in the club: invited, and told in the club.',
  member: 'Already in the club, and can see the event.',
};

const FIELD =
  'mt-1 w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 py-3 text-[1rem] text-ink outline-none focus:border-emphasis';

export function EventTextInvite({ event }: { event: ClubEvent }) {
  const id = useId();
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ outcome: EventTextOutcome; words: string } | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);

  function startOver() {
    setName('');
    setPhone('');
    setMade(null);
    setError(null);
    setCopied(null);
  }

  async function make() {
    if (!isCompletePhone(phone) || making) return;
    setMaking(true);
    setError(null);
    const result = await textEventInvite({ eventId: event.id, phone, name });
    setMaking(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const member = result.outcome !== 'added';
    const url =
      member || !result.token
        ? `${siteOrigin()}/events/${event.id}`
        : eventTextInviteUrl(event.id, result.token);
    setMade({
      outcome: result.outcome,
      words: eventTextBody({
        name,
        from: account.displayName,
        title: event.title,
        when: eventWhen(event.startTime, event.timezone, event.allDay),
        url,
        member,
      }),
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className="mt-3 flex min-h-[46px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis bg-paper font-bold font-head text-[0.875rem] text-emphasis"
      >
        Invite by text
      </button>
    );
  }

  const who = name.trim() ? (name.trim().split(/\s+/)[0] ?? 'them') : 'them';
  return (
    <section
      aria-label="Invite by text"
      className="mt-3 overflow-hidden rounded-[14px] border border-line bg-paper p-3.5"
    >
      <p className="font-bold font-head text-[0.9375rem] text-ink">Invite by text</p>
      {made ? (
        <>
          <p role="status" className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
            {SAID[made.outcome]}
          </p>
          <p className="mt-2.5 whitespace-pre-wrap break-words rounded-[12px] bg-tint px-3 py-2.5 text-[0.8125rem] text-ink leading-[1.45]">
            {made.words}
          </p>
          <div className="mt-3 flex gap-2">
            <a
              href={textInviteLink(phone, made.words)}
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white"
            >
              Text {who} the invitation
            </a>
            <button
              type="button"
              onClick={() => {
                void copyLink(made.words).then(setCopied);
              }}
              className="min-h-[44px] flex-none rounded-full bg-tint px-3.5 font-bold font-head text-[0.8125rem] text-ink2"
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
            onClick={startOver}
            className="mt-3 min-h-[40px] font-bold text-[0.8125rem] text-emphasis underline underline-offset-2"
          >
            Invite someone else by text
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
            You text it from your own phone. If they are not in the club, their link shows them the
            event and lets them join with this mobile number.
          </p>
          <label htmlFor={`${id}-name`} className="mt-3 block font-bold text-[0.8125rem] text-ink">
            Their name <span className="font-normal text-grey">(optional)</span>
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            autoComplete="off"
            maxLength={80}
            className={FIELD}
          />
          <label htmlFor={`${id}-phone`} className="mt-3 block font-bold text-[0.8125rem] text-ink">
            Their mobile number
          </label>
          <input
            id={`${id}-phone`}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            placeholder="(415) 555-0123"
            onChange={(e) => {
              setPhone(formatPhoneInput(e.target.value));
            }}
            className={FIELD}
          />
          {error ? (
            <p role="alert" className="mt-2.5 text-[0.78125rem] text-destructive leading-[1.45]">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex gap-2.5">
            <button
              type="button"
              disabled={making}
              onClick={() => {
                startOver();
                setOpen(false);
              }}
              className="flex min-h-[48px] flex-none items-center justify-center rounded-[11px] border border-line px-4 font-bold font-head text-[0.875rem] text-emphasis disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isCompletePhone(phone) || making}
              className="flex min-h-[48px] flex-1 items-center justify-center rounded-[11px] bg-action font-bold font-head text-[0.875rem] text-white disabled:opacity-40"
            >
              {making ? 'Making the text…' : 'Make the text'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
