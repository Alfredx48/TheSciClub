import { Link } from 'react-router-dom';
import type { EventTextInvite } from '@/lib/event-invite';
import { INVITE_PARAM } from '@/lib/invite-token';
import { TEXT_INVITE_PARAM } from '@/lib/text-invites';

/**
 * The top of an event's page opened from a texted invite (20261207150000):
 * who asked, and joining, which is how they answer. For a number, Join opens
 * with it filled in and no code to wait for (20261206120000). A link sent by
 * any app has no number (20261207190000): Join takes its token as an emailed
 * invite's, and they sign up with their own number or email. Once in, an
 * invite-only event already has them on its list.
 */
export function TextedInvite({ token, invite }: { token: string; invite: EventTextInvite }) {
  const first = invite.guestName?.trim().split(/\s+/)[0];
  const from = invite.inviterName?.trim().split(/\s+/)[0];
  const join = invite.byNumber
    ? `/join?${TEXT_INVITE_PARAM}=${encodeURIComponent(token)}`
    : `/join?${INVITE_PARAM}=${encodeURIComponent(token)}`;
  return (
    <section aria-label="Your invite" className="rounded-[14px] bg-plate px-4 pt-4 pb-4 text-white">
      <p className="font-extrabold font-head text-[1rem] leading-[1.35]">
        {first ? `${first}, ` : ''}
        {from
          ? `${first ? 'you' : 'You'}’re invited by ${from}.`
          : `${first ? 'you' : 'You'}’re invited.`}
      </p>
      <p className="mt-1 text-[#B9CADF] text-[0.8125rem] leading-[1.45]">
        Join The SCI Club to say if you can come, see who else is going and talk with them before
        the day.{invite.byNumber ? ' There is no code to wait for.' : ''}
      </p>
      <Link
        to={join}
        className="mt-3 flex min-h-[48px] items-center justify-center rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold"
      >
        Accept invite and join the club
      </Link>
    </section>
  );
}
