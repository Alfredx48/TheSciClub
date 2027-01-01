import { MessageSquareText } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';

const FeedbackForm = lazy(() => import('./feedback-form'));

/** At the foot of every page: tells us what is wrong with the wiki, or could be better. */
export function Feedback({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
        className={className}
      >
        <MessageSquareText aria-hidden="true" className="h-5 w-5 shrink-0" />
        Give feedback
      </button>
      {open && (
        <Suspense>
          <FeedbackForm
            onClose={() => {
              setOpen(false);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
