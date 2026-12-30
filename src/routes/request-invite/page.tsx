import { useEffect, useState } from 'react';
import { Link, type Location, useLocation, useNavigate } from 'react-router-dom';
import { InviteRequestPanel } from '@/routes/request-invite/request-panel';

/**
 * Asking for an invite, signed out (the owner, 2026-10-28; 20261102050000).
 * The form is InviteRequestPanel's, shared with the blocked screen.
 */
export default function RequestInvitePage() {
  // From Welcome back, when no account signs in with what was typed (the
  // owner, 2026-12-08): the number or address comes along, filled in.
  const { state, pathname, hash } = useLocation() as Location<{
    phone?: unknown;
    email?: unknown;
  } | null>;
  const navigate = useNavigate();
  const from = state ?? {};
  const phone = typeof from.phone === 'string' && from.phone !== '' ? from.phone : '';
  const email = typeof from.email === 'string' ? from.email : '';
  // From the wiki's update form (2026-12-29): their name, email and what they
  // just updated come after the #, which no server is sent. Read once, then
  // taken out of the address.
  const [wiki] = useState(() => new URLSearchParams(hash.slice(1)));
  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true, state });
  }, [hash, navigate, pathname, state]);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-[480px] bg-canvas px-[18px] pt-[max(16px,env(safe-area-inset-top))] pb-[max(28px,env(safe-area-inset-bottom))]">
      <Link to="/join" className="inline-block py-2 font-bold text-[0.875rem] text-emphasis">
        ← Back
      </Link>
      <h1 className="mt-2 font-extrabold font-display text-[1.5rem] text-ink leading-tight">
        Request an invite
      </h1>
      <InviteRequestPanel
        askPhone
        initialPhone={phone}
        initialEmail={email || (wiki.get('email') ?? '')}
        initialName={wiki.get('name') ?? ''}
        initialNote={wiki.get('note') ?? ''}
        done={
          <Link
            to="/join"
            className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold"
          >
            Done
          </Link>
        }
      />
    </main>
  );
}
