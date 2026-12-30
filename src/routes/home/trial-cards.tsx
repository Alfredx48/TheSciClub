import { type RefObject, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { trackAction, trialExposed, trialSurvey, useTrialTools } from '@/lib/posthog';

/**
 * What the tests-only analytics trial adds to Home: a shortcut to Events whose
 * words are the A/B test, a question with two answers, and a button its flag
 * turns on. Only a build with the trial in it loads this file, and each draws
 * nothing until its switch arrives.
 */
export default function TrialCard({ kind }: { kind: 'shortcut' | 'survey' | 'top' }) {
  const { flag, variant, survey } = useTrialTools();
  // Keyed, so other words are seen for a second of their own.
  if (kind === 'shortcut')
    return variant ? <EventsShortcut key={variant} variant={variant} /> : null;
  if (kind === 'survey') return survey ? <Survey /> : null;
  return flag ? <BackToTop /> : null;
}

const CARD = 'mb-[11px] rounded-[17px] border border-line bg-tint p-3.5';
const QUIET =
  'min-h-[44px] rounded-[13px] px-3 font-bold font-head text-[0.875rem] text-emphasis hover:bg-paper';

/** Half of it on screen for a second, with the app in front, is seen, as a post on Home is. */
function useSeen(ref: RefObject<HTMLElement | null>, onSeen: () => void) {
  const call = useRef(onSeen);
  call.current = onSeen;
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let half = false;
    const look = () => {
      clearTimeout(timer);
      if (!half || document.visibilityState !== 'visible') return;
      timer = setTimeout(() => {
        stop();
        call.current();
      }, 1000);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        // The first report comes however little is on screen, so its share is read too.
        const last = entries.at(-1);
        half = last?.isIntersecting === true && last.intersectionRatio >= 0.5;
        look();
      },
      { threshold: 0.5 },
    );
    const stop = () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', look);
    };
    document.addEventListener('visibilitychange', look);
    observer.observe(element);
    return stop;
  }, [ref]);
}

/** The same place either way; only the words differ. */
const WORDS = { control: 'See upcoming events', variant: 'Find something to do' };

function EventsShortcut({ variant }: { variant: keyof typeof WORDS }) {
  const ref = useRef<HTMLLIElement>(null);
  useSeen(ref, trialExposed);
  return (
    <li ref={ref}>
      <Link
        to="/events"
        data-trial-control="events_shortcut"
        onClick={() => {
          trackAction('events_shortcut_opened');
        }}
        className="mb-[11px] flex min-h-[52px] items-center justify-center rounded-[17px] border border-line bg-tint px-4 font-bold font-head text-[0.9375rem] text-emphasis hover:bg-line"
      >
        {WORDS[variant]}
      </Link>
    </li>
  );
}

const ANSWERED = 'sciclub.trialSurveyAnswered';

function answeredBefore(): boolean {
  try {
    return window.localStorage.getItem(ANSWERED) !== null;
  } catch {
    return false;
  }
}

function Survey() {
  const [state, setState] = useState<'asking' | 'thanks' | 'gone'>(() =>
    answeredBefore() ? 'gone' : 'asking',
  );
  if (state === 'gone') return null;

  function answer(given: 'yes' | 'no' | 'dismissed') {
    trialSurvey(given);
    setState(given === 'dismissed' ? 'gone' : 'thanks');
    try {
      window.localStorage.setItem(ANSWERED, '1');
    } catch {
      // Asked again next time, which is the harmless way to fail.
    }
  }

  return (
    <li>
      {state === 'thanks' ? (
        <p role="status" className={`${CARD} font-semibold text-[0.9375rem] text-ink`}>
          Thank you. That helps.
        </p>
      ) : (
        <Question onAnswer={answer} />
      )}
    </li>
  );
}

function Question({ onAnswer }: { onAnswer: (given: 'yes' | 'no' | 'dismissed') => void }) {
  const ref = useRef<HTMLElement>(null);
  useSeen(ref, () => {
    trialSurvey('shown');
  });
  return (
    <section ref={ref} aria-labelledby="trial-survey" className={CARD}>
      <h2 id="trial-survey" className="font-extrabold font-head text-[1rem] text-ink leading-[1.3]">
        Is it easy to find what you want in the app?
      </h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {(['yes', 'no'] as const).map((given) => (
          <button
            key={given}
            type="button"
            onClick={() => {
              onAnswer(given);
            }}
            className="min-h-[44px] min-w-[5rem] rounded-[13px] bg-action px-4 font-bold font-head text-[0.875rem] text-white hover:bg-action-hi"
          >
            {given === 'yes' ? 'Yes' : 'No'}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            onAnswer('dismissed');
          }}
          className={QUIET}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

function BackToTop() {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.currentTarget.closest('.overflow-y-auto')?.scrollTo({ top: 0 });
      }}
      className={`${QUIET} mx-auto block`}
    >
      Back to top
    </button>
  );
}
