import { useId, useState } from 'react';
import { confirmEmailCode } from '@/lib/email-proof';
import { type Verification, verifyAddressCode, verifyResetCode } from '@/lib/email-verification';

export function EmailCode({
  label = 'Code from the email',
  verify,
  onDone,
  onOther,
}: {
  label?: string;
  verify: (code: string) => Promise<Verification>;
  onDone: () => void;
  onOther?: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function check() {
    if (busy || value.length !== 6) return;
    setBusy(true);
    setError('');
    try {
      const result = await verify(value);
      setValue('');
      if (result === 'done') onDone();
      else if (result === 'other') onOther?.();
      else
        setError(
          result === 'changed'
            ? 'Your sign-in details changed. Reload and try again.'
            : 'That code is incorrect or expired. Check the newest email.',
        );
    } catch {
      setError('Could not check the code. Try again.');
    } finally {
      setBusy(false);
    }
  }
  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      const code = /\b\d{6}\b/.exec(text)?.[0] ?? text.replace(/\D/g, '');
      if (code.length !== 6) {
        setError('Copy the six digits from your email first.');
        return;
      }
      setValue(code);
      setError('');
    } catch {
      setError('Could not paste. Type the code instead.');
    }
  }
  return (
    <div className="my-3 text-sm text-ink">
      <label className="block font-bold" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        disabled={busy}
        value={value}
        onChange={(event) => {
          setValue(event.target.value.replace(/\D/g, '').slice(0, 6));
          setError('');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void check();
          }
        }}
        className="mt-1.5 block w-full rounded-xl border border-line bg-paper px-3 py-2 text-center font-bold text-2xl tracking-[0.3em] focus:border-emphasis"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || value.length !== 6}
          onClick={() => {
            void check();
          }}
          className="min-h-[44px] rounded-xl bg-action px-4 font-bold text-white disabled:opacity-50"
        >
          {busy ? 'Checking…' : 'Verify code'}
        </button>
        {'clipboard' in navigator && typeof navigator.clipboard.readText === 'function' ? (
          <button
            type="button"
            disabled={busy}
            className="min-h-[44px] px-2 font-bold text-emphasis underline"
            onClick={() => {
              void paste();
            }}
          >
            Paste code
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="mt-2 text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function AddressCode({
  pending,
  both = false,
  reload,
}: {
  pending: string;
  both?: boolean;
  reload: () => void;
}) {
  const [current, setCurrent] = useState(false);
  const [first, setFirst] = useState(false);
  return (
    <>
      {both ? (
        <>
          <p className="mt-3 text-sm" role="status">
            {first
              ? 'One address confirmed. Confirm the other inbox to finish.'
              : 'Confirm both inboxes. Choose where you received the six-digit code.'}
          </p>
          <p className="my-1 break-all text-sm">
            New address: {pending.slice(0, 1)}•••@{pending.split('@')[1]}
          </p>
          <label className="block text-sm font-bold">
            Code sent to
            <select
              value={current ? 'current' : 'new'}
              onChange={(e) => {
                setCurrent(e.target.value === 'current');
              }}
              className="ml-2 min-h-[44px] rounded-lg bg-paper px-2 text-ink"
            >
              <option value="new">New address</option>
              <option value="current">Current address</option>
            </select>
          </label>
        </>
      ) : null}
      <EmailCode
        key={String(current)}
        verify={(code) => verifyAddressCode(pending, current ? 'current' : 'new', code)}
        onDone={reload}
        onOther={() => {
          setFirst(true);
          setCurrent(!current);
        }}
      />
    </>
  );
}

export function ProofCode({ onDone }: { onDone: () => void }) {
  return (
    <EmailCode
      verify={async (code) => {
        const result = await confirmEmailCode(code);
        if (result === 'failed') throw new Error('Unavailable');
        return result === 'proved' ? 'done' : 'invalid';
      }}
      onDone={onDone}
    />
  );
}

export function ResetCode({ email }: { email: string }) {
  return (
    <EmailCode
      verify={(code) => verifyResetCode(email, code)}
      onDone={() => {
        window.location.replace('/reset-password');
      }}
    />
  );
}
