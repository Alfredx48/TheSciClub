import { lazy, Suspense, useState } from 'react';
import { clear, usePicked } from './compare';

const CompareTable = lazy(() =>
  import('./compare-table').then(({ CompareTable }) => ({ default: CompareTable })),
);

/** At the foot of every page once something is picked: how many, and the way to see them side by side. */
export function CompareBar() {
  const picked = usePicked();
  const [open, setOpen] = useState(false);
  if (picked.length === 0) return null;
  return (
    <>
      {/* Room for it, so it never covers the foot of the page. */}
      <div aria-hidden="true" className="h-20" />
      <div className="fixed inset-x-0 bottom-0 z-40 border-line border-t bg-paper/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgb(0_0_0/0.08)] backdrop-blur">
        <div className="mx-auto flex max-w-[76rem] items-center justify-between gap-3 px-4 py-3">
          <p aria-live="polite" className="font-bold">
            {picked.length === 1 ? '1 picked to compare' : `${picked.length} picked to compare`}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={clear}
              className="min-h-11 rounded-full px-4 font-bold text-emphasis hover:bg-tint"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={picked.length < 2}
              onClick={() => {
                setOpen(true);
              }}
              className="min-h-11 rounded-full bg-gold px-5 font-bold text-on-gold hover:bg-gold-hi disabled:opacity-60"
            >
              {picked.length < 2 ? 'Pick one more' : 'Compare'}
            </button>
          </div>
        </div>
      </div>
      {open && (
        <Suspense>
          <CompareTable
            picked={picked}
            onClose={() => {
              setOpen(false);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
