import { PrimaryButton, Question, Sub } from '@/routes/onboarding/chrome';

/**
 * Welcome back, for a number or email no account has: said on a screen of its
 * own, before any code is sent (the owner, 2026-12-08: "First check if the
 * number or email is in the system then send a code if it is or show a
 * redirect screen explaining the number or email is not in the system with one
 * button to try a different account and another to request an invite").
 */
export function NoAccountStep({
  kind,
  shown,
  onTryAnother,
  onRequestInvite,
}: {
  kind: 'phone' | 'email';
  /** The number or address as typed. */
  shown: string;
  onTryAnother: () => void;
  onRequestInvite: () => void;
}) {
  const what = kind === 'phone' ? 'number' : 'email';
  return (
    <div>
      <Question>No account with this {what}</Question>
      <Sub>
        We couldn't find an account with <b className="text-emphasis">{shown}</b>, so no{' '}
        {kind === 'phone' ? 'code' : 'link'} was sent. Check it for a typo.
      </Sub>
      <Sub>
        {kind === 'phone'
          ? 'Joined with email, Google or Apple? Sign in that way, then add your number on Me → Account.'
          : 'Joined with your number, Google or Apple? Sign in that way.'}{' '}
        Got an invite? Open its link to join. New to the club? Request an invite.
      </Sub>
      <div className="mt-6">
        <PrimaryButton type="button" onClick={onTryAnother}>
          Try a different account
        </PrimaryButton>
      </div>
      <button
        type="button"
        onClick={onRequestInvite}
        className="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis"
      >
        Request an invite
      </button>
    </div>
  );
}
