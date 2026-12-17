import { ClipboardList } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { afterFirstContent } from '@/lib/page-speed';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * One question from the club's administrators (20261201130000), under the
 * first card on Home, until the member answers or says Not now. Says whether
 * the answer keeps their name.
 */

interface Survey {
  id: string;
  question: string;
  kind: 'choice' | 'scale' | 'text';
  choices: string[] | null;
  anonymous: boolean;
}

type Failure = Parameters<typeof describeError>[0];

const CHOICE =
  'min-h-[44px] rounded-[11px] border-[1.6px] border-line bg-paper px-3.5 py-2 text-left font-semibold text-[0.9375rem] text-ink hover:border-emphasis disabled:opacity-60';

/** Cached in memory for the session; cleared after answering, dismissing or signing out. */
let cachedSurvey: Promise<Survey | null> | null = null;

export function forgetSurveyCache(): void {
  cachedSurvey = null;
}

onForgetSharedReads(forgetSurveyCache);

function readSurvey(): Promise<Survey | null> {
  if (cachedSurvey) return cachedSurvey;
  const run = Promise.resolve(getSupabase().rpc('my_survey'))
    .then(({ data, error: failed }) => {
      if (failed) {
        if (cachedSurvey === run) cachedSurvey = null;
        return null;
      }
      return (data as Survey | null) ?? null;
    })
    .catch(() => {
      if (cachedSurvey === run) cachedSurvey = null;
      return null;
    });
  cachedSurvey = run;
  return run;
}

export function SurveyCard({
  className,
  ready = afterFirstContent,
}: {
  className?: string;
  ready?: () => Promise<void>;
}) {
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [state, setState] = useState<'asking' | 'sending' | 'thanks' | 'gone'>('asking');
  const [words, setWords] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      void readSurvey().then((found) => {
        if (live && found) setSurvey(found);
      });
    };
    if (cachedSurvey) {
      load();
    } else {
      void ready().then(() => {
        // Give the feed priority and cancel work for a fleeting visit.
        if (live) timer = setTimeout(load, 1200);
      });
    }
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ready]);

  if (!survey || state === 'gone') return null;

  async function answer(args: { p_choice?: number; p_score?: number; p_words?: string }) {
    if (!survey) return;
    setState('sending');
    const { error: failed } = (await getSupabase().rpc('survey_answer', {
      p_id: survey.id,
      ...args,
    })) as { error: Failure | null };
    if (failed) {
      setError(describeError(failed, 'Could not send your answer.'));
      setState('asking');
      return;
    }
    forgetSurveyCache();
    setState('thanks');
  }

  function notNow() {
    if (!survey) return;
    setState('gone');
    forgetSurveyCache();
    void Promise.resolve(getSupabase().rpc('survey_dismiss', { p_id: survey.id })).catch(
      () => undefined,
    );
  }

  const busy = state === 'sending';
  return (
    <li className={className}>
      <section
        aria-labelledby="home-survey-title"
        className="rounded-[17px] border border-line bg-tint p-3.5"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="grid h-10 w-10 flex-none place-items-center rounded-full bg-paper text-emphasis"
          >
            <ClipboardList className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <p className="font-bold text-[0.75rem] text-grey uppercase tracking-[0.08em]">
              A question from the club
            </p>
            <h2
              id="home-survey-title"
              className="mt-0.5 font-extrabold font-head text-[1rem] text-ink leading-[1.3]"
            >
              {survey.question}
            </h2>
          </span>
        </div>

        {state === 'thanks' ? (
          <p className="mt-3 font-semibold text-[0.9375rem] text-ink" role="status">
            Thank you. That helps.
          </p>
        ) : (
          <>
            {survey.kind === 'choice' && survey.choices ? (
              <div className="mt-3 grid gap-2">
                {survey.choices.map((c, i) => (
                  <button
                    key={c}
                    type="button"
                    disabled={busy}
                    className={CHOICE}
                    onClick={() => {
                      void answer({ p_choice: i });
                    }}
                  >
                    {c}
                  </button>
                ))}
              </div>
            ) : null}
            {survey.kind === 'scale' ? (
              <fieldset className="mt-3">
                <legend className="text-[0.8125rem] text-ink2">
                  1 is the lowest, 5 the highest
                </legend>
                <div className="mt-2 grid grid-cols-5 gap-2">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={busy}
                      className={`${CHOICE} text-center`}
                      onClick={() => {
                        void answer({ p_score: n });
                      }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {survey.kind === 'text' ? (
              <div className="mt-3">
                <textarea
                  aria-labelledby="home-survey-title"
                  className="min-h-[88px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink outline-none focus:border-emphasis"
                  maxLength={1000}
                  value={words}
                  onChange={(e) => {
                    setWords(e.target.value);
                  }}
                />
                <button
                  type="button"
                  disabled={busy || !words.trim()}
                  className="mt-2 min-h-[44px] rounded-full bg-gold px-5 font-bold text-[0.9375rem] text-on-gold disabled:opacity-60"
                  onClick={() => {
                    void answer({ p_words: words });
                  }}
                >
                  {busy ? 'Sending…' : 'Send'}
                </button>
              </div>
            ) : null}
            <p className="mt-3 text-[0.8125rem] text-ink2 leading-[1.45]">
              {survey.anonymous
                ? 'Anonymous: your answer is kept without your name.'
                : 'The club’s administrators see your answer with your name.'}
            </p>
            {error ? (
              <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              onClick={notNow}
              className="mt-1 min-h-[44px] font-semibold text-[0.875rem] text-ink2 underline"
            >
              Not now
            </button>
          </>
        )}
      </section>
    </li>
  );
}
