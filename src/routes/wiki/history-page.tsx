import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  type EquipmentVersion,
  FIELD_LABELS,
  restoreEquipment,
  useEquipment,
  useEquipmentHistory,
  useEquipmentRole,
} from '@/lib/equipment';

/**
 * Every change to one product, newest first: who made it, when, which fields
 * it touched and what they said before. Restore puts the product back as it
 * was before that change; the restore is itself a change, kept like any other,
 * so nothing is ever lost by pressing it.
 *
 * The wiki's editors only (administrators, org admins and mentors), as the
 * history is theirs to answer for.
 */
export default function EquipmentHistoryPage() {
  const { id } = useParams<{ id: string }>();
  const role = useEquipmentRole();
  const product = useEquipment(id);
  const history = useEquipmentHistory(id);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (role === null) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  if (role !== 'editor') {
    return (
      <p className="px-6 py-10 text-center text-[0.875rem] text-ink2">
        Only the club's administrators, org admins and mentors can see a product's history.
      </p>
    );
  }

  const restore = async (version: EquipmentVersion) => {
    setBusy(version.id);
    setProblem(null);
    const result = await restoreEquipment(version.id);
    setBusy(null);
    if (!result.ok) {
      setProblem(result.error);
      return;
    }
    history.reload();
    product.reload();
  };

  const row = product.value?.row;
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-10 md:px-6">
        <h1 className="font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          History
        </h1>
        {row ? (
          <p className="mt-0.5 text-[0.875rem] text-ink2">
            <Link
              to={`/chat/wiki/${row.id}`}
              className="font-semibold text-emphasis hover:underline"
            >
              {row.model}
            </Link>{' '}
            by {row.manufacturer}
          </p>
        ) : null}

        {problem ? (
          <p role="alert" className="mt-3 text-[0.875rem] text-destructive">
            {problem}
          </p>
        ) : null}

        {history.loading && !history.value ? (
          <p role="status" className="py-8 text-center text-[0.875rem] text-grey">
            Loading…
          </p>
        ) : history.error ? (
          <p className="py-8 text-center text-[0.875rem] text-ink2">{history.error}</p>
        ) : (
          <ol className="mt-4 space-y-2.5">
            {(history.value ?? []).map((version) => (
              <li
                key={version.id}
                className="rounded-[14px] border border-line bg-paper px-3.5 py-3"
              >
                <p className="text-[0.8125rem] text-grey">
                  {when(version.editedAt)} ·{' '}
                  <span className="font-semibold text-ink2">
                    {version.editorName ??
                      (version.changed.includes('imported')
                        ? 'The research sheet'
                        : version.changed.includes('upkeep')
                          ? 'Wiki upkeep'
                          : 'Deleted member')}
                  </span>
                </p>
                <p className="mt-1 text-[0.9375rem] text-ink">{describe(version)}</p>
                {version.suggesterName ? (
                  <p className="text-[0.8125rem] text-grey">Suggested by {version.suggesterName}</p>
                ) : null}
                {version.before ? (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer font-semibold text-[0.8125rem] text-emphasis">
                      What it said before
                    </summary>
                    <dl className="mt-1.5 space-y-1">
                      {version.changed.map((field) => (
                        <div key={field} className="text-[0.8125rem]">
                          <dt className="inline font-semibold text-ink2">
                            {FIELD_LABELS[field] ?? field}:{' '}
                          </dt>
                          <dd className="inline text-ink [overflow-wrap:anywhere]">
                            {shown((version.before as Record<string, unknown>)[field])}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ) : null}
                {version.before ? (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      void restore(version);
                    }}
                    className="mt-2 min-h-[36px] rounded-full bg-tint px-3.5 font-bold font-head text-[0.8125rem] text-ink2 hover:bg-line disabled:opacity-60"
                  >
                    {busy === version.id ? 'Restoring…' : 'Restore what it was before this'}
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function describe(version: EquipmentVersion): string {
  if (!version.before) {
    return version.changed.includes('imported') ? 'Added from the research sheet.' : 'Added.';
  }
  // The pictures the research found, copied into the club's storage after
  // the products were (2026-12-01).
  if (version.changed.includes('imported')) return 'Picture added from the research sheet.';
  // A change made by the club's own upkeep, not by a member: "upkeep" marks
  // it and is not a field (2026-12-01, makers whose sites had gone).
  const names = version.changed
    .filter((field) => field !== 'upkeep')
    .map((field) =>
      field === 'hidden_at' ? 'hidden or shown' : (FIELD_LABELS[field] ?? field).toLowerCase(),
    );
  return `${version.restoredFrom ? 'Restored an earlier version: ' : 'Changed '}${names.join(', ')}.`;
}

function shown(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '(empty)' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '(empty)';
}

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
