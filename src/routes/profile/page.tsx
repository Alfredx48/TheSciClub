import { Check, Loader2, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AccountProblem } from '@/components/account-problem';
import { AppNav } from '@/components/app-nav';
import { useAccount } from '@/lib/account';
import { useAnnounce } from '@/lib/announce';
import { describeThrown } from '@/lib/describe-error';
import { MEMBER_LIST_ITEM_MAX, memberTextMax } from '@/lib/member-limits';
import { trackAction } from '@/lib/posthog';
import { signInDoor } from '@/lib/sign-in-destination';
import { cn } from '@/lib/utils';
import { loadDetails, type MemberDetails } from '@/routes/profile/details-api';
import { OrganizationsPicker } from '@/routes/profile/organizations-picker';
import { loadAnswers, saveAnswers, saveDeclined } from '@/routes/profile/profile-api';
import { profilePercent, stepBeside, stepHref, stepPosition } from '@/routes/profile/progress';
import {
  type Answer,
  type Answers,
  advancesItself,
  canDecline,
  firstOpenScreen,
  isAnswered,
  type Question,
  questionsOn,
  SCREENS,
  stepFrom,
  toggleMany,
} from '@/routes/profile/questions';
import { StepTop } from '@/routes/profile/step-top';

/**
 * The profile survey.
 *
 * A screen at a time, each saved as it is left. Every question can be skipped — the
 * deck has to work for a half-filled profile anyway, and a form that will not
 * let you past a question you do not want to answer is a form you abandon
 * rather than one you answer honestly.
 *
 * Screens of nothing but single-choice questions advance themselves once
 * answered. On those there is genuinely nothing left to do, and asking somebody
 * to confirm it is a tap for no reason — the pattern is from the mock and it is
 * the thing that makes a twelve-screen survey feel short.
 *
 * Opened from Your answers (answers.tsx) as `?screen=N`, it starts on that
 * screen, and its way out goes back there instead of to Me: somebody who came
 * to change one answer is done when it is changed.
 */
export default function ProfileSurveyPage() {
  const account = useAccount();
  const location = useLocation();
  const navigate = useNavigate();
  const announce = useAnnounce();
  const [params] = useSearchParams();
  const fromAnswers = params.has('screen');
  // From a reminder (20261022040000): open where it was left.
  const resume = params.has('resume');
  // From Home's card: the one screen it asked about, then back there.
  const oneScreen = Boolean((location.state as { oneScreen?: boolean } | null)?.oneScreen);
  // From Your profile (the owner, 2026-11-12): Next walks the open screens only,
  // skipping answered ones; Change is that one screen, then back.
  const walk = params.has('walk');
  const only = params.has('only');
  const exitTo = oneScreen ? '/home' : fromAnswers ? '/profile/answers' : '/me';
  const [index, setIndex] = useState(() => screenFrom(params.get('screen')));
  const [answers, setAnswers] = useState<Answers>({});
  // Loaded and written alongside the answers, because declining is an answer —
  // see 20260917030000. Held as a Set because every use of it is a membership
  // test and the array is only the shape the database stores.
  const [declined, setDeclined] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    trackAction('profile_opened');
  }, []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // For the one percentage and the way back to the details.
  const [details, setDetails] = useState<MemberDetails | null>(null);

  useEffect(() => {
    if (account.status !== 'member') return;
    void loadDetails().then((result) => {
      if (result.ok) setDetails(result.details);
    });
    // Saved over screen by screen: the row as it is now.
    void loadAnswers({ fresh: true }).then((result) => {
      if (result.ok) {
        setAnswers(result.answers);
        setDeclined(result.declined);
        if (resume) setIndex(firstOpenScreen(result.answers, result.declined) ?? 0);
      } else setError(result.error);
      setLoading(false);
    });
  }, [account.status, resume]);

  const screen = SCREENS[index];

  const commit = useCallback(
    (next: number) => {
      if (!screen || !account.userId) return;
      setSaving(true);
      saveAnswers(account.userId, screen.keys, answers)
        .then((result) => {
          if (!result.ok) {
            setError(result.error ?? 'Could not save that.');
            return;
          }
          setError(null);
          // Each screen is saved as it is left, which nothing else says.
          // Forward steps over a screen with nothing to ask (stepFrom), so
          // every way onward — Continue, Skip, Rather not say, an answer that
          // moves on by itself — lands on one that has.
          const target =
            next >= SCREENS.length
              ? next
              : walk
                ? (firstOpenScreen(answers, declined, next) ?? SCREENS.length)
                : stepFrom(next, 1, answers);
          if (target >= SCREENS.length || oneScreen || only) {
            announce('Your answers are saved.');
            void navigate(exitTo, { replace: true });
            return;
          }
          announce('Saved.');
          setIndex(target);
        })
        .catch((e: unknown) => {
          setError(describeThrown(e, 'Could not save that.'));
        })
        .finally(() => {
          setSaving(false);
        });
    },
    [screen, account.userId, answers, declined, navigate, announce, exitTo, oneScreen, walk, only],
  );

  /**
   * Record that this screen's questions are ones they would rather not answer,
   * and move on.
   *
   * Pressed again on a screen already declined, it takes the decline back
   * rather than doing nothing — somebody who changes their mind should not
   * have to guess that the only way out is to type an answer. The whole set is
   * written because that is the shape the column holds; see saveDeclined.
   */
  const decline = useCallback(() => {
    if (!screen || !account.userId) return;
    const keys = questionsOn(screen, answers)
      .map((q) => q.key)
      .filter(canDecline);
    if (keys.length === 0) return;

    const undoing = keys.every((k) => declined.has(k));
    const next = new Set(declined);
    for (const key of keys) {
      if (undoing) next.delete(key);
      else next.add(key);
    }
    setDeclined(next);

    setSaving(true);
    saveDeclined(account.userId, next)
      .then((result) => {
        if (!result.ok) {
          // Put it back. A decline that silently failed would show a finished
          // ring on Me and an unfinished one on the next load.
          setDeclined(declined);
          setError(result.error ?? 'Could not save that.');
          return;
        }
        setError(null);
        if (!undoing) commit(index + 1);
      })
      .catch((e: unknown) => {
        setDeclined(declined);
        setError(describeThrown(e, 'Could not save that.'));
      })
      .finally(() => {
        setSaving(false);
      });
  }, [screen, account.userId, answers, declined, index, commit]);

  /**
   * Whether the screen we are on was already complete when we arrived on it.
   *
   * This is what stops auto-advance from being a trap. A screen of
   * single-choice questions should move on when somebody *answers* the last
   * one — but arriving at a screen that is already answered, which is exactly
   * what happens when you press Back to change something, must not bounce you
   * straight out again. Without this you can never revise an answer on
   * Education, Day to day, Family or Mentoring: the screen ejects you before
   * you can touch it.
   */
  const completeOnArrival = useRef(false);
  const arrivedAt = useRef(-1);

  useEffect(() => {
    if (!screen || loading) return;
    if (arrivedAt.current === index) return;
    arrivedAt.current = index;
    completeOnArrival.current = questionsOn(screen, answers).every((q) =>
      isAnswered(q, answers, declined),
    );
  }, [screen, index, answers, declined, loading]);

  // A screen with nothing left to decide moves on by itself — but only if the
  // person decided it here, not if it was already done before they arrived.
  useEffect(() => {
    if (!screen || loading || saving) return;
    if (arrivedAt.current !== index) return;
    if (completeOnArrival.current) return;
    if (!advancesItself(screen, answers)) return;
    const questions = questionsOn(screen, answers);
    if (questions.length === 0) return;
    if (!questions.every((q) => isAnswered(q, answers, declined))) return;
    const timer = setTimeout(() => {
      commit(index + 1);
    }, 260);
    return () => {
      clearTimeout(timer);
    };
  }, [screen, answers, declined, loading, saving, index, commit]);

  // Arriving on a screen with nothing to ask — a ?screen= link to "The
  // specifics" for somebody it does not apply to — goes on to the next one
  // that has something, as Continue would have.
  useEffect(() => {
    if (!screen || loading) return;
    if (questionsOn(screen, answers).length > 0) return;
    const next = stepFrom(index, 1, answers);
    if (next >= SCREENS.length) void navigate(exitTo, { replace: true });
    else setIndex(next);
  }, [screen, loading, answers, index, navigate, exitTo]);

  if (account.status === 'error') return <AccountProblem account={account} />;
  if (account.status === 'loading') return <div className="min-h-dvh bg-canvas" />;
  if (account.status !== 'member')
    return (
      <Navigate to={signInDoor(`${location.pathname}${location.search}${location.hash}`)} replace />
    );
  // A reminder or an old link: where the profile was left, details included.
  if (resume) return <Navigate to={`/profile/next${notificationParam(location.search)}`} replace />;
  if (!screen) return <Navigate to="/me" replace />;

  const questions = questionsOn(screen, answers);
  const here = { kind: 'survey', screen: index } as const;
  const { position, total } = stepPosition(here, answers);
  const before = only ? null : stepBeside(here, -1, answers);
  const percent = details ? profilePercent(details, answers, declined) : null;
  const isLast = walk
    ? firstOpenScreen(answers, declined, index + 1) === null
    : stepFrom(index + 1, 1, answers) >= SCREENS.length;
  const declinable = questions.filter((q) => canDecline(q.key));
  const alreadyDeclined = declinable.length > 0 && declinable.every((q) => declined.has(q.key));

  function set(key: string, value: Answer) {
    setAnswers((a) => ({ ...a, [key]: value }));
  }

  // Full viewport height on a phone, so the footer is pinned under the thumb.
  // On a desktop the page grows to its content instead: pinning put 461
  // measured pixels of empty canvas between the last answer and Continue, and
  // this flow asks twelve questions in a row.
  //
  // The tab bar stays (the owner, 2026-11-01): a phone had no way out but the
  // small Finish later. A tab leaves as that does, so it saves this screen's
  // answers first; `contents` leaves the bar a child of the flex column, whose
  // order paints it under the screen on a phone and over it on a desktop.
  return (
    <div className="flex h-dvh flex-col bg-canvas lg:h-auto lg:min-h-dvh">
      <div
        className="contents"
        onClickCapture={() => {
          if (!account.userId) return;
          void saveAnswers(account.userId, screen.keys, answers).catch(() => undefined);
        }}
      >
        <AppNav />
      </div>
      <main className="mx-auto flex min-h-0 w-full max-w-[520px] flex-1 flex-col">
        {/* The way out is on every screen: it saves this one first. */}
        <StepTop
          onBack={
            before
              ? () => {
                  if (before.kind === 'survey') {
                    setIndex(before.screen);
                    return;
                  }
                  // Back into the details: this screen's answers go first.
                  if (account.userId)
                    void saveAnswers(account.userId, screen.keys, answers).catch(() => undefined);
                  void navigate(stepHref(before, walk));
                }
              : null
          }
          doneLabel={walk ? 'Done for now' : fromAnswers ? 'Finish' : 'Finish later'}
          onDone={() => {
            commit(SCREENS.length);
          }}
          disabled={saving || loading}
          position={position}
          total={total}
          percent={percent}
        />

        <div className="flex-1 overflow-y-auto px-[18px] pt-4 pb-3 lg:flex-none lg:overflow-visible">
          <h1 className="font-extrabold font-display text-[1.4375rem] text-ink leading-tight tracking-[-0.01em]">
            {screen.title}
          </h1>
          {screen.hint ? (
            <p className="mt-2 text-[0.8375rem] text-ink2 leading-[1.5]">{screen.hint}</p>
          ) : null}
          {screen.details ? (
            <section className="mt-4 rounded-[13px] bg-tint px-3.5 py-3">
              <h2 className="font-bold font-head text-[0.8125rem] text-ink">
                {screen.details.title}
              </h2>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[0.8125rem] text-ink2 leading-[1.5]">
                {screen.details.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {screen.organizations && !loading ? <OrganizationsPicker /> : null}

          {loading ? (
            <p className="py-10 text-center text-[0.875rem] text-grey">Loading your answers…</p>
          ) : (
            questions.map((question) => (
              <QuestionBlock
                key={question.key}
                question={question}
                value={answers[question.key] ?? null}
                onChange={(v) => {
                  set(question.key, v);
                }}
                // A lone question's title repeats the screen's, so it is left
                // out — except a yes/no, whose buttons say nothing without it:
                // "Mentoring" over Yes and No is not a question.
                solo={questions.length === 1 && question.kind !== 'yesno' && !screen.organizations}
              />
            ))
          )}
          <div className="h-4" />
        </div>

        <footer className="flex-none px-[18px] pt-3 pb-[max(22px,env(safe-area-inset-bottom))]">
          {error ? (
            <p role="alert" className="mb-2.5 text-[0.8125rem] text-destructive leading-[1.45]">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => {
              commit(index + 1);
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] bg-gold font-bold font-head text-on-gold text-[0.9375rem] transition-colors hover:bg-gold-hi disabled:opacity-40 disabled:hover:bg-gold"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : only ? (
              'Save'
            ) : isLast ? (
              'Finish'
            ) : (
              'Continue'
            )}
          </button>
          {/* Two different things, and the difference is the point.

            Skip leaves the answer blank, which is honestly indistinguishable
            from "have not got to it yet" — so the ring keeps counting it as
            undone and the profile stays unfinished, which is right for
            somebody who means to come back.

            Prefer not to say is a decision, and the ring counts it. Without it
            somebody who is never going to answer this one is shown an
            unfinished profile for ever with no way to say otherwise, which is
            what the owner asked for. Collapsing the two would either nag the
            people who have decided or quietly finish a profile somebody meant
            to return to. */}
          <div className="mt-1 flex flex-wrap gap-1">
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => {
                commit(index + 1);
              }}
              className="flex min-h-[38px] flex-1 basis-[9rem] items-center justify-center rounded-[13px] font-bold text-[0.84375rem] text-grey transition-colors hover:bg-tint hover:text-ink2"
            >
              Skip this one
            </button>
            {declinable.length > 0 ? (
              <button
                type="button"
                disabled={saving || loading}
                onClick={() => {
                  decline();
                }}
                aria-pressed={alreadyDeclined}
                className={cn(
                  'flex min-h-[38px] flex-1 basis-[9rem] items-center justify-center rounded-[13px] font-bold text-[0.84375rem] transition-colors',
                  alreadyDeclined
                    ? 'bg-tint text-ink2 hover:bg-line'
                    : 'text-grey hover:bg-tint hover:text-ink2',
                )}
              >
                {alreadyDeclined ? 'Rather not say ✓' : 'Rather not say'}
              </button>
            ) : null}
          </div>
        </footer>
      </main>
    </div>
  );
}

function QuestionBlock({
  question,
  value,
  onChange,
  solo,
}: {
  question: Question;
  value: Answer;
  onChange: (value: Answer) => void;
  solo: boolean;
}) {
  const selected = Array.isArray(value) ? value : [];
  const atCap = question.max !== undefined && selected.length >= question.max;

  const [otherOpen, setOtherOpen] = useState(false);
  const [otherDraft, setOtherDraft] = useState('');
  const otherInputRef = useRef<HTMLInputElement>(null);

  // The box is opened by the member's own tap, so the caret belongs in it —
  // moved here rather than with autoFocus so it happens on opening and not on
  // every render, and so a screen reader is told about the box that appeared.
  useEffect(() => {
    if (otherOpen) otherInputRef.current?.focus();
  }, [otherOpen]);

  // Answers this member typed rather than picked. Derived from what is saved,
  // not remembered in state, so they survive a reload and a walk back through
  // the survey with Back.
  //
  // It follows that tapping one off removes its chip rather than leaving it
  // unselected, and that is the right way round: an offered option is always
  // there to pick up again, but one of your own is on the screen because you
  // chose it, and an unchosen one is just gone.
  const ownAnswers = selected.filter((answer) => !question.options?.includes(answer));

  const chip = (option: string) => {
    const on = selected.includes(option);
    return (
      <button
        key={option}
        type="button"
        aria-pressed={on}
        disabled={!on && atCap}
        onClick={() => {
          onChange(toggleMany(selected, option, question.max));
        }}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 font-semibold text-[0.84375rem]',
          on ? 'bg-action text-white' : 'border border-line bg-paper text-ink2',
          !on && atCap && 'opacity-40',
        )}
      >
        {on ? <Check className="h-3.5 w-3.5" /> : null}
        {option}
      </button>
    );
  };

  function closeOther() {
    setOtherOpen(false);
    setOtherDraft('');
  }

  function addOther() {
    const entry = otherDraft.trim().replace(/\s+/g, ' ');
    if (!entry) return;

    // Matched without case, so "back to school" does not become a second chip
    // beside "Back to school". The first spelling wins; the member can remove
    // it if they want the other.
    const already = [...(question.options ?? []), ...selected].find(
      (existing) => existing.toLowerCase() === entry.toLowerCase(),
    );
    const answer = already ?? entry;

    if (!selected.includes(answer)) onChange(toggleMany(selected, answer, question.max));
    closeOther();
  }

  return (
    <section className="mt-6">
      {solo ? null : (
        <h2 className="mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
          {question.title}
        </h2>
      )}

      {question.kind === 'text' ? (
        <textarea
          aria-label={question.title}
          placeholder={question.placeholder}
          maxLength={memberTextMax(question.column)}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          className="min-h-[120px] w-full resize-none rounded-[13px] border-[1.6px] border-line bg-paper px-3.5 py-3 text-[1rem] leading-[1.5] outline-none focus:border-emphasis"
        />
      ) : null}

      {question.kind === 'yesno' ? (
        <div className="flex flex-wrap gap-2">
          {[true, false].map((option) => (
            <button
              key={String(option)}
              type="button"
              aria-pressed={value === option}
              onClick={() => {
                onChange(option);
              }}
              className={cn(
                'rounded-full px-4 py-2 font-semibold text-[0.84375rem]',
                value === option ? 'bg-action text-white' : 'border border-line bg-paper text-ink2',
              )}
            >
              {option ? 'Yes' : 'No'}
            </button>
          ))}
        </div>
      ) : null}

      {question.kind === 'one' ? (
        <div className="flex flex-wrap gap-2">
          {question.options?.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={value === option}
              onClick={() => {
                onChange(option);
              }}
              className={cn(
                'rounded-full px-3.5 py-2 font-semibold text-[0.84375rem]',
                value === option ? 'bg-action text-white' : 'border border-line bg-paper text-ink2',
              )}
            >
              {option}
            </button>
          ))}
        </div>
      ) : null}

      {question.kind === 'many' ? (
        <>
          {question.groups?.map((group) => (
            <fieldset key={group.title} className="mb-3.5">
              <legend className="mb-2 font-extrabold font-head text-[0.71875rem] text-grey uppercase tracking-[0.13em]">
                {group.title}
              </legend>
              <div className="flex flex-wrap gap-2">{group.options.map(chip)}</div>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            {/* The offered options, then anything this member typed for
                themselves. Own answers render after, and identically — once it
                is chosen it is one of your answers, not a lesser kind. Without
                this second list a custom answer would be saved and then
                invisible, with no way to take it back off. */}
            {[...(question.groups ? [] : (question.options ?? [])), ...ownAnswers].map(chip)}

            {/* "Add your own" rather than "Something else". The self-care list
                used to carry an option by that name, and two controls with one
                name on a screen is a coin toss for anybody reading it out; the
                option is gone now, and this is still the better name — it says
                what pressing it does rather than naming the gap it fills. */}
            {question.allowOther && !otherOpen && !atCap ? (
              <button
                type="button"
                onClick={() => {
                  setOtherOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-line border-dashed bg-paper px-3.5 py-2 font-semibold text-[0.84375rem] text-emphasis"
              >
                <Plus className="h-3.5 w-3.5" />
                Add your own
              </button>
            ) : null}
          </div>

          {question.allowOther && otherOpen ? (
            <div className="mt-2.5 flex gap-2">
              {/* Enter submits, because a one-line box that ignores Enter is a
                  box people retype into. */}
              <input
                ref={otherInputRef}
                aria-label={`Your own answer — ${question.title}`}
                maxLength={MEMBER_LIST_ITEM_MAX}
                value={otherDraft}
                onChange={(e) => {
                  setOtherDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addOther();
                  }
                  if (e.key === 'Escape') closeOther();
                }}
                placeholder={question.otherPlaceholder ?? 'In your own words'}
                className="min-h-[44px] min-w-0 flex-1 rounded-[13px] border-[1.6px] border-line bg-paper px-3.5 text-[1rem] outline-none focus:border-emphasis"
              />
              <button
                type="button"
                onClick={addOther}
                disabled={!otherDraft.trim()}
                className="min-h-[44px] flex-none rounded-[13px] bg-action px-4 font-bold font-head text-[0.875rem] text-white disabled:opacity-40"
              >
                Add
              </button>
            </div>
          ) : null}
          {question.max !== undefined ? (
            <p className="mt-2 text-[0.75rem] text-grey">
              {selected.length} of {question.max} chosen
              {atCap ? ' — deselect one to change your mind' : ''}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** A pressed notification's `?n=`, kept through the redirect so it is marked read. */
function notificationParam(search: string): string {
  const n = new URLSearchParams(search).get('n');
  return n === null ? '' : `?n=${encodeURIComponent(n)}`;
}

/** The screen `?screen=` names, or the first when it names none. */
function screenFrom(param: string | null): number {
  const n = Number(param);
  return Number.isInteger(n) && n >= 0 && n < SCREENS.length ? n : 0;
}
