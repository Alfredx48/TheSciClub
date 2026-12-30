import { useEffect, useRef, useState } from 'react';
import { trackAction, useTrialCollecting } from '@/lib/posthog';
import { getTrialAuthSession } from '@/lib/posthog/auth-bridge';
import type { Step } from '@/routes/onboarding/types';

type Flow = 'login' | 'join';

/**
 * Logging in and signing up, counted by fixed name for the tests-only
 * analytics trial: which door opened, that somebody started, that a login
 * failed. Never an address, a number, a code or an error's words. That it
 * worked is counted where the session arrives (src/lib/posthog), before the
 * visit takes the member's own name, so nothing here says so.
 *
 * Counting starts late: the trial loads after the page, then waits for a yes.
 * Whatever screen is up at that moment is counted, and nothing from before it.
 */
export function useCountSignIn(step: Step, signedOut: boolean) {
  const collecting = useTrialCollecting();
  const counts = useRef(collecting);
  counts.current = collecting;
  const opened = useRef(new Set<Step>());
  const flow = useRef<Flow | null>(null);
  useEffect(() => {
    // Signed in, or out again: the next try is a new one.
    if (!signedOut) flow.current = null;
  }, [signedOut]);
  useEffect(() => {
    // A yes taken back ends that visit's counts: another yes starts afresh.
    if (collecting) return;
    opened.current.clear();
    flow.current = null;
  }, [collecting]);
  useEffect(() => {
    if (!collecting || !signedOut || (step !== 'signin' && step !== 'join')) return;
    // The session is here before their member row is, so this screen is still up
    // when a member's own yes switches counting on. It was not theirs to open.
    if (getTrialAuthSession() !== null || opened.current.has(step)) return;
    opened.current.add(step);
    trackAction(step === 'signin' ? 'login_opened' : 'signup_opened');
  }, [step, signedOut, collecting]);

  const [count] = useState(() => ({
    /** Counted once, however many codes and buttons one try takes. */
    started(next: Flow) {
      if (!counts.current || flow.current === next) return;
      flow.current = next;
      trackAction(next === 'login' ? 'login_started' : 'join_started');
    },
    /** The next press is a new try. Joining has no such count. */
    failed() {
      if (flow.current !== 'login') return;
      flow.current = null;
      if (counts.current) trackAction('login_failed');
    },
  }));
  return count;
}

/**
 * The first welcome question, seen by an account that has said yes. A new
 * member is asked after signing in, often with that question already up, so it
 * is counted at the yes if it still is. Once answered, it is not counted late.
 */
export function useCountWelcome(onFirstQuestion: boolean) {
  const collecting = useTrialCollecting();
  useEffect(() => {
    if (collecting && onFirstQuestion) trackAction('onboarding_started');
  }, [collecting, onFirstQuestion]);
}
