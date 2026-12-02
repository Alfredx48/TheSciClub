import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ClubMark } from '@/components/club-mark';
import { describeError, type Failure } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';

/**
 * /stop/:id, the Unsubscribe link in an email to a guest outside the club
 * (20261202140000, the owner, 2026-12-02): somebody who answered an event
 * from its public page, or got an organization's invitation, has no Me to
 * switch emails off on. One tap here stops every email to that address that
 * can be stopped; it can be started again.
 *
 * It waits for the tap rather than stopping on opening, so a mail program
 * that opens links to check them stops nothing. The address shows only
 * half-written: the link is all anybody needs, and all they learn.
 */

interface Status {
  address: string;
  stopped: boolean;
}

export default function StopEmailsPage() {
  const { id = '' } = useParams();
  const [status, setStatus] = useState<Status | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const run = { cancelled: false };
    void (async () => {
      const { data, error: readError } = (await getSupabase().rpc('email_stop_status', {
        p_id: id,
      })) as { data: Status[] | null; error: Failure | null };
      if (run.cancelled) return;
      // A link that is not one (or not a uuid at all) reads as not found.
      setStatus(readError ? null : (data?.[0] ?? null));
    })();
    return () => {
      run.cancelled = true;
    };
  }, [id]);

  async function choose(stopped: boolean) {
    if (!status) return;
    setBusy(true);
    setError(null);
    const { data, error: writeError } = (await getSupabase().rpc('email_stop_set', {
      p_id: id,
      p_stopped: stopped,
    })) as { data: boolean | null; error: Failure | null };
    setBusy(false);
    if (writeError || data === null) {
      setError(
        writeError ? describeError(writeError, 'That was not changed.') : 'That was not changed.',
      );
      return;
    }
    setStatus({ ...status, stopped: data });
  }

  return (
    <main className="min-h-dvh bg-paper">
      <div className="bg-plate px-4 pt-[max(16px,env(safe-area-inset-top))] pb-5 text-white">
        <header className="pb-3">
          <Link to="/join" aria-label="The SCI Club">
            <ClubMark size={44} className="h-11 w-auto" />
          </Link>
        </header>
        <h1 className="font-extrabold font-head text-[1.4375rem] leading-[1.28]">
          Emails from The SCI Club
        </h1>
      </div>

      <div className="mx-auto max-w-[34rem] px-4 pt-5 pb-10">
        {status === undefined ? (
          <p className="text-[0.875rem] text-grey">Loading…</p>
        ) : status === null ? (
          <p className="text-[0.9375rem] text-ink leading-[1.5]">
            This unsubscribe link does not work. Check that the whole link was opened.
          </p>
        ) : status.stopped ? (
          <>
            <p role="status" className="text-[0.9375rem] text-ink leading-[1.5]">
              Done. We won’t email <strong>{status.address}</strong> about events you RSVP’d to, or
              send it invitations from organizations.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void choose(false);
              }}
              className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis disabled:opacity-50"
            >
              {busy ? 'One moment…' : 'Turn these emails back on'}
            </button>
          </>
        ) : (
          <>
            <p className="text-[0.9375rem] text-ink leading-[1.5]">
              Stop emailing <strong>{status.address}</strong> about events you RSVP’d to, and
              sending it invitations from organizations?
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void choose(true);
              }}
              className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold disabled:opacity-50"
            >
              {busy ? 'One moment…' : 'Unsubscribe'}
            </button>
          </>
        )}
        {error ? (
          <p role="alert" className="mt-3 text-[0.8125rem] text-destructive leading-[1.45]">
            {error}
          </p>
        ) : null}
        <p className="mt-6 text-[0.8125rem] text-ink2 leading-[1.5]">
          A member of the club? Choose which emails you get in{' '}
          <Link
            to="/me?tab=settings"
            className="whitespace-nowrap font-semibold text-emphasis underline"
          >
            Me › Settings
          </Link>
          .
        </p>
      </div>
    </main>
  );
}
