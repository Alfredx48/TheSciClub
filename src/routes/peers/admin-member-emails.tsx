import { useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { ADMIN_SITE } from '@/lib/push/payload';
import { getSupabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';

/**
 * Emails, in a member's "For administrators" section (the owner, 2026-12-02:
 * "keep track of which emails have been sent and see them as admins on their
 * peer pages"): the emails the club sent to their sign-in address in the
 * last 90 days, each once as it last stood, from admin_member_emails
 * (20261202170000), which reads what Resend reported (delivery_log).
 */

export interface MemberEmail {
  sent_at: string;
  subject: string | null;
  outcome: string;
  reason: string | null;
}

const OUTCOME: Record<string, string> = {
  sent: 'Sent',
  delivered: 'Delivered',
  delayed: 'Delayed',
  bounced: 'Bounced',
  complained: 'Marked as spam',
  failed: 'Failed',
  suppressed: 'Not sent: address blocked',
};

/** Arrived, or on its way. */
const FINE = new Set(['sent', 'delivered', 'delayed']);

export function outcomeLabel(outcome: string): string {
  return OUTCOME[outcome] ?? outcome.charAt(0).toUpperCase() + outcome.slice(1);
}

/** "Dec 2, 9:14 AM", with the year when it is not this one. */
function when(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

type State =
  | { status: 'loading' }
  | { status: 'ready'; emails: MemberEmail[]; address: string | null }
  | { status: 'hidden' }
  | { status: 'error'; message: string };

export function AdminMemberEmails({ memberId }: { memberId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void (async () => {
      const [{ data, error }, address] = await Promise.all([
        getSupabase()
          .rpc('admin_member_emails', { p_member: memberId })
          .abortSignal(controller.signal) as unknown as Promise<{
          data: MemberEmail[] | null;
          error: { code?: string; message: string } | null;
        }>,
        getSupabase()
          .rpc('admin_member_email', { p_member: memberId })
          .abortSignal(controller.signal)
          .then((r) => (typeof r.data === 'string' ? r.data : null)),
      ]);
      if (controller.signal.aborted) return;
      // Not there yet (a database before 20261202170000), or not an administrator.
      if (error?.code === 'PGRST202' || error?.code === '42501') {
        setState({ status: 'hidden' });
        return;
      }
      if (error) {
        setState({ status: 'error', message: describeError(error, 'Could not load the emails.') });
        return;
      }
      setState({ status: 'ready', emails: data ?? [], address });
    })();
    return () => {
      controller.abort();
    };
  }, [memberId]);

  if (state.status === 'hidden') return null;

  return (
    <>
      <h3 className="mt-4 mb-2 font-bold text-[0.78125rem] text-grey">Emails</h3>
      <div className="flow-root rounded-[17px] border border-line bg-paper px-3.5 py-1">
        {state.status === 'loading' ? (
          <p className="py-2.5 text-[0.8125rem] text-grey">Loading…</p>
        ) : state.status === 'error' ? (
          <p role="alert" className="py-2.5 text-[0.8125rem] text-destructive">
            {state.message}
          </p>
        ) : state.emails.length === 0 ? (
          <p className="py-2.5 text-[0.8125rem] text-ink2">No emails in the last 90 days.</p>
        ) : (
          <ul>
            {state.emails.map((email, i) => (
              <li
                key={`${email.sent_at}:${String(i)}`}
                className="flex items-start justify-between gap-3 border-line border-b py-2.5 last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block break-words text-[0.85rem] text-ink leading-[1.4]">
                    {email.subject ?? 'No subject'}
                  </span>
                  <span className="block text-[0.75rem] text-grey">{when(email.sent_at)}</span>
                </span>
                <span
                  className={cn(
                    'max-w-[40%] flex-none pt-0.5 text-right font-semibold text-[0.75rem]',
                    FINE.has(email.outcome) ? 'text-ink2' : 'text-destructive',
                  )}
                >
                  {outcomeLabel(email.outcome)}
                  {email.reason && !FINE.has(email.outcome) ? (
                    <span className="block font-normal">{email.reason}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-2 text-[0.75rem] text-grey leading-[1.45]">
        Emails the club sent in the last 90 days to this member’s sign-in address
        {state.status === 'ready' && state.address ? ':' : '.'}
        {state.status === 'ready' && state.address ? (
          <span className="block break-words text-ink2">{state.address}</span>
        ) : null}{' '}
        The status is what the mail service reported. To read one, open{' '}
        <a
          href={`${ADMIN_SITE}?view=sent`}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-emphasis underline"
        >
          Admin › Sent
        </a>{' '}
        on the admin site.
      </p>
    </>
  );
}
