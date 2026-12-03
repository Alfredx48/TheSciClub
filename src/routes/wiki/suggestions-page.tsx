import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  decideSuggestion,
  FIELD_LABELS,
  fieldText,
  useEquipmentRole,
  useWaitingSuggestions,
  type WaitingSuggestion,
} from '@/lib/equipment';
import { cn } from '@/lib/utils';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';

/**
 * The suggestions members have made to the equipment wiki, oldest first, for
 * its editors (administrators, org admins and mentors) to add or not
 * (20261203230000). Each shows, field by field, what the page said when it
 * was suggested and what it would say, and warns where the page has changed
 * since. Adding saves it as any edit is saved, kept in History with who
 * suggested it; either way the member reads the outcome on the product's page.
 */
export default function EquipmentSuggestionsPage() {
  const role = useEquipmentRole();
  const waiting = useWaitingSuggestions(role === 'editor');

  if (role === null || (role === 'editor' && waiting.loading && !waiting.value)) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  if (role !== 'editor') {
    return (
      <p className="px-6 py-10 text-center text-[0.875rem] text-ink2">
        Only the club's administrators, org admins and mentors look at suggested changes.
      </p>
    );
  }

  const list = waiting.value ?? [];
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-10 md:px-6">
        <WikiBreadcrumbs trail={[]} />
        <h1 className="mt-0.5 font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          Suggested changes
        </h1>
        <p className="mt-1 text-[0.8125rem] text-grey leading-snug">
          From members who are not editors. Add one and it is saved as your change, with their name
          in its History; either way they see what happened on the product's page.
        </p>

        {waiting.error ? (
          <p className="py-8 text-center text-[0.875rem] text-ink2">{waiting.error}</p>
        ) : list.length === 0 ? (
          <p className="py-10 text-center text-[0.875rem] text-grey">Nothing waiting.</p>
        ) : (
          <ol className="mt-4 space-y-3">
            {list.map((s) => (
              <SuggestionCard key={s.id} suggestion={s} onDecided={waiting.reload} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function SuggestionCard({
  suggestion: s,
  onDecided,
}: {
  suggestion: WaitingSuggestion;
  onDecided: () => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const moved = Object.keys(s.fields).filter(
    (f) => JSON.stringify(s.before[f] ?? null) !== JSON.stringify(s.nowIs[f] ?? null),
  );

  const decide = async (approve: boolean) => {
    setBusy(true);
    setProblem(null);
    const result = await decideSuggestion(s.id, approve, note);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.error);
      return;
    }
    onDecided();
  };

  return (
    <li className="rounded-[14px] border border-line bg-paper px-3.5 py-3">
      <p className="text-[0.8125rem] text-grey">
        <span className="font-semibold text-ink2">{s.suggesterName}</span> ·{' '}
        {new Date(s.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
      </p>
      <Link
        to={`/chat/wiki/${s.equipmentId}`}
        className="mt-0.5 block font-bold font-head text-[1rem] text-emphasis hover:underline"
      >
        {s.manufacturer} {s.model}
      </Link>

      <dl className="mt-2 space-y-2">
        {Object.entries(s.fields).map(([field, value]) => (
          <div key={field} className="rounded-[10px] bg-tint px-3 py-2 text-[0.8125rem]">
            <dt className="font-semibold text-ink2">{FIELD_LABELS[field] ?? field}</dt>
            <dd className="mt-0.5 text-grey line-through [overflow-wrap:anywhere]">
              {fieldText(s.before[field])}
            </dd>
            <dd className="font-semibold text-ink [overflow-wrap:anywhere]">{fieldText(value)}</dd>
            {moved.includes(field) ? (
              <dd className="mt-1 text-[0.75rem] text-[#8A5A00]">
                The page has changed since: it now says {fieldText(s.nowIs[field])}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>

      {s.note ? (
        <p className="mt-2 text-[0.8125rem] text-ink2 [overflow-wrap:anywhere]">
          <span className="font-semibold">Where it comes from:</span> {s.note}
        </p>
      ) : null}

      <label className="mt-3 block">
        <span className="mb-1 block font-semibold text-[0.78125rem] text-ink2">
          A word for them (optional; they read it)
        </span>
        <input
          type="text"
          value={note}
          maxLength={300}
          onChange={(e) => {
            setNote(e.target.value);
          }}
          className="min-h-[40px] w-full rounded-[10px] border-[1.6px] border-line bg-paper px-3 text-[0.875rem] text-ink outline-none focus:border-emphasis"
        />
      </label>

      {problem ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
          {problem}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void decide(true);
          }}
          className="min-h-[40px] rounded-full bg-action px-4 font-bold font-head text-[0.875rem] text-white hover:bg-action-hi disabled:opacity-60"
        >
          Add to the page
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void decide(false);
          }}
          className={cn(
            'min-h-[40px] rounded-full bg-tint px-4 font-bold font-head text-[0.875rem] text-ink2 hover:bg-line disabled:opacity-60',
          )}
        >
          Don't add it
        </button>
      </div>
    </li>
  );
}
