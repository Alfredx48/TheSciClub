import { useSyncExternalStore } from 'react';
import { type Answer, answer, askAgain, onQuestion, type Question, question } from './analytics';
import { usePicked } from './compare';
import { PRIVACY } from './privacy';

/** The page as it was written out has no question: whether to ask is known only on the device. */
const useQuestion = () => useSyncExternalStore<Question>(onQuestion, question, () => 'none');

const ANSWERS: readonly { to: Answer; label: string }[] = [
  { to: 'no', label: 'No' },
  { to: 'yes', label: 'Yes' },
];

/** Where the law wants it, asks before visits are counted. Neither answer stands out. */
export function CountQuestion() {
  const open = useQuestion() === 'open';
  // What is being compared has the foot of the screen first.
  const comparing = usePicked().length > 0;
  if (!open || comparing) return null;
  const choose = (to: Answer) => {
    answer(to);
    document.getElementById('content')?.focus({ preventScroll: true });
  };
  return (
    // Sticky, not fixed: at the end of the page it is under the foot, and covers nothing.
    <section
      aria-labelledby="count-question"
      className="sticky bottom-0 z-40 border-line border-t bg-paper pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgb(0_0_0/0.08)]"
    >
      <div className="mx-auto flex max-w-[76rem] flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1 basis-80">
          <h2 id="count-question" className="font-bold">
            May we count your visit?
          </h2>
          <p className="text-[0.9375rem] text-ink2">
            Google Analytics would use cookies to show us which pages people use. No ads.{' '}
            <a
              href="https://policies.google.com/technologies/partner-sites"
              className="text-emphasis underline underline-offset-4 hover:decoration-2"
            >
              How Google uses this data
            </a>{' '}
            <a
              href={PRIVACY}
              className="text-emphasis underline underline-offset-4 hover:decoration-2"
            >
              Privacy policy
            </a>
          </p>
        </div>
        <div className="flex gap-2 max-sm:w-full">
          {ANSWERS.map(({ to, label }) => (
            <button
              key={to}
              type="button"
              onClick={() => {
                choose(to);
              }}
              className="min-h-11 min-w-24 rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint max-sm:flex-1"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** At the foot of the page, to change the answer. */
export function CountAgain({ className }: { className: string }) {
  if (useQuestion() !== 'answered') return null;
  return (
    <button type="button" onClick={askAgain} className={className}>
      Cookie choice
    </button>
  );
}
