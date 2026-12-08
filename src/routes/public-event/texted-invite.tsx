import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  answerTextInvite,
  type EventTextInvite,
  fetchTextInviteAnswer,
  type InviteAnswer,
} from '@/lib/event-invite';
import { INVITE_PARAM } from '@/lib/invite-token';
import { TEXT_INVITE_PARAM } from '@/lib/text-invites';
import { cn } from '@/lib/utils';
import { ANSWERS, SAVED } from '@/routes/public-event/invite-accept';

/**
 * The top of an event's page opened from a texted invite (20261207150000) or
 * one shared by any app (20261207190000): who asked, and Going, Maybe or
 * Can't go, without joining the club (the owner, 2026-12-07: "Make it possible
 * to accept without joining the club"; 20261207220000). Going or Maybe puts
 * them on the guest list: the first time with their name (already known for
 * a number texted with one) and an email if they want word of changes.
 *
 * Joining stays on offer. For a number, Join opens with it filled in and no
 * code to wait for (20261206120000); a shared link has no number, so Join
 * takes its token as an emailed invite's. Once in, an invite-only event
 * already has them on its list.
 */
export function TextedInvite({ token, invite }: { token: string; invite: EventTextInvite }) {
  const first = invite.guestName?.trim().split(/\s+/)[0];
  const from = invite.inviterName?.trim().split(/\s+/)[0];
  const host = from ?? 'the host';
  const join = invite.byNumber
    ? `/join?${TEXT_INVITE_PARAM}=${encodeURIComponent(token)}`
    : `/join?${INVITE_PARAM}=${encodeURIComponent(token)}`;

  // Undefined while read.
  const [answer, setAnswer] = useState<InviteAnswer | null | undefined>(undefined);
  // Going or Maybe tapped, waiting for their name.
  const [picked, setPicked] = useState<InviteAnswer | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  useEffect(() => {
    let cancelled = false;
    void fetchTextInviteAnswer(token).then((value) => {
      if (!cancelled) setAnswer(value);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const listed = answer === 'going' || answer === 'interested';

  async function save(next: InviteAnswer, guest?: { name: string; email: string }) {
    setSaving(true);
    setError(null);
    const result = await answerTextInvite(token, next, guest);
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setAnswer(next);
    setPicked(null);
  }

  function choose(next: InviteAnswer) {
    if (next !== 'no' && !listed && !invite.guestName?.trim()) {
      setError(null);
      setPicked(next);
      return;
    }
    setPicked(null);
    void save(next);
  }

  const shown = picked ?? answer;
  const status = saving
    ? 'Saving your answer…'
    : picked
      ? `Add your name so ${host} knows who you are.`
      : answer
        ? SAVED[answer]
        : answer === null
          ? `Are you coming? ${from ?? 'The host'} will see your answer. You don’t need to join the club.`
          : '';
  const emailOk = email.trim() === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

  return (
    <section
      aria-label="Your invite"
      className="rounded-[16px] border-[1.6px] border-gold bg-paper px-4 pt-4 pb-4"
    >
      <p className="font-extrabold font-head text-[1.0625rem] text-ink leading-[1.35]">
        {first ? `${first}, ` : ''}
        {from
          ? `${first ? 'you' : 'You'}’re invited by ${from}.`
          : `${first ? 'you' : 'You'}’re invited.`}
      </p>
      <p role="status" className="mt-1 min-h-[1.3em] text-[0.875rem] text-ink2 leading-[1.45]">
        {status}
      </p>

      <fieldset className="mt-3 grid grid-cols-3 gap-2">
        <legend className="sr-only">Your answer</legend>
        {ANSWERS.map((choice) => {
          const chosen = shown === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              aria-pressed={chosen}
              disabled={saving || answer === undefined}
              onClick={() => {
                if (!chosen) choose(choice.value);
              }}
              className={cn(
                'flex min-h-[48px] items-center justify-center rounded-[13px] px-2 font-bold font-head text-[0.9375rem] disabled:opacity-60',
                chosen
                  ? 'bg-gold text-on-gold'
                  : 'border-[1.6px] border-emphasis bg-paper text-emphasis',
              )}
            >
              {choice.label}
            </button>
          );
        })}
      </fieldset>

      {picked ? (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !emailOk || saving) return;
            void save(picked, { name, email });
          }}
        >
          <label htmlFor="texted-name" className="block font-bold text-[0.8125rem] text-ink">
            Your name, for {from ? `${from}’s` : 'the host’s'} guest list
          </label>
          <input
            id="texted-name"
            autoComplete="name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2.5 text-[1rem] text-ink outline-none focus:border-emphasis"
          />
          <label htmlFor="texted-email" className="mt-3 block font-bold text-[0.8125rem] text-ink">
            Your email, to hear if anything changes{' '}
            <span className="font-normal text-ink2">(optional)</span>
          </label>
          <input
            id="texted-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
            className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2.5 text-[1rem] text-ink outline-none focus:border-emphasis"
          />
          <button
            type="submit"
            disabled={saving || !name.trim() || !emailOk}
            className="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Send my answer'}
          </button>
        </form>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2.5 text-[0.8125rem] text-destructive leading-[1.45]">
          {error}
        </p>
      ) : null}

      {listed && !picked ? (
        <div className="mt-4 rounded-[14px] bg-plate px-4 pt-4 pb-4 text-white">
          <p className="font-extrabold font-head text-[1rem] leading-[1.35]">
            Join The SCI Club to see who else is going and talk with them before the day.
          </p>
          <p className="mt-1 text-[#B9CADF] text-[0.8125rem] leading-[1.45]">
            You don’t have to: you’re on the guest list either way.
            {invite.byNumber ? ' There is no code to wait for.' : ''}
          </p>
          <Link
            to={join}
            className="mt-3 flex min-h-[48px] items-center justify-center rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold"
          >
            Join the club
          </Link>
        </div>
      ) : answer === 'no' && !picked ? (
        <p className="mt-3 text-[0.875rem] text-ink2 leading-[1.45]">
          {`Thanks for letting ${host} know. If that changes, choose Going or Maybe.`}
        </p>
      ) : answer === null && !picked ? (
        <p className="mt-3 text-[0.8125rem] text-ink2 leading-[1.45]">
          Or{' '}
          <Link to={join} className="font-bold text-emphasis underline underline-offset-2">
            join The SCI Club
          </Link>{' '}
          to see who else is going and talk with them before the day.
        </p>
      ) : null}
    </section>
  );
}
