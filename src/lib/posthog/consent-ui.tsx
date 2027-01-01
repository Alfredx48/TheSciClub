import { useLayoutEffect, useSyncExternalStore } from 'react';
import { LIVE_ANALYTICS } from '@/lib/posthog';
import { getTrialAuthSession, subscribeTrialAuth } from '@/lib/posthog/auth-bridge';
import {
  getTrialConsent,
  setAnalyticsConsent,
  setReplayConsent,
  subscribeTrialConsent,
} from '@/lib/posthog/consent';
import { getTrialRuntime, type TrialUiStatus } from '@/lib/posthog/runtime';
import { isBannerEligiblePath } from '@/lib/posthog/screens';
import { cn } from '@/lib/utils';
import { ACCOUNT_CHOICE, saveChoice } from './account-choice';
import { ChoiceError, MemberChoice, useChoice } from './choice-ui';

function isSignedOut(): boolean {
  return getTrialAuthSession() === null;
}

function subscribeUiStatus(listener: () => void): () => void {
  return getTrialRuntime().subscribeUiStatus(listener);
}

function getUiStatusSnapshot(): TrialUiStatus {
  return getTrialRuntime().getUiStatus();
}

/**
 * Voluntary, no-credential consent banner shown on safe entry screens
 * (including pre-login /join and signed-in tabs) until the tester chooses.
 */
export function TrialConsentBanner({ pathname }: { pathname: string }) {
  if (ACCOUNT_CHOICE) return <MemberChoice pathname={pathname} />;
  return <DeviceBanner pathname={pathname} />;
}

function DeviceBanner({ pathname }: { pathname: string }) {
  const consent = useSyncExternalStore(subscribeTrialConsent, getTrialConsent, getTrialConsent);
  const status = useSyncExternalStore(subscribeUiStatus, getUiStatusSnapshot, getUiStatusSnapshot);
  const cleanPath = pathname.replace(/\/+$/, '') || '/';

  // The Join screens have no Settings link, so keep withdrawal in the form.
  const signedOut = useSyncExternalStore(subscribeTrialAuth, isSignedOut, isSignedOut);
  if (!consent.privacySignal && cleanPath === '/join' && consent.analyticsChoice === 'granted') {
    return (
      <aside
        aria-label={LIVE_ANALYTICS ? 'Website analytics choice' : 'Test site analytics choice'}
        // Never counted itself, and always here: it must not pause the page's click map.
        data-trial-no-capture=""
        className="mx-auto my-3 flex flex-wrap max-w-[460px] items-center justify-between gap-2 rounded-[12px] border border-line bg-paper/95 px-3 py-1.5 shadow-sm backdrop-blur-sm"
      >
        <span className="min-w-0 flex-1 text-[0.78125rem] text-ink2 leading-snug">
          {status.killSwitch
            ? LIVE_ANALYTICS
              ? 'Analytics is paused.'
              : 'Test analytics is paused by the test server.'
            : signedOut
              ? LIVE_ANALYTICS
                ? 'Analytics is on until you sign in.'
                : 'Test analytics is on until you sign in.'
              : LIVE_ANALYTICS
                ? 'Analytics is on for this account.'
                : 'Test analytics is on for this account.'}
        </span>
        <button
          type="button"
          onClick={() => {
            setAnalyticsConsent('declined');
          }}
          className="min-h-[32px] flex-none whitespace-nowrap rounded-[8px] border border-line bg-canvas px-2.5 py-1 font-bold text-[0.75rem] text-ink hover:bg-tint"
        >
          {LIVE_ANALYTICS ? 'Turn off analytics' : 'Turn off test analytics'}
        </button>
      </aside>
    );
  }

  if (
    consent.privacySignal ||
    consent.analyticsChoice !== 'unset' ||
    status.killSwitch ||
    !isBannerEligiblePath(pathname)
  ) {
    return null;
  }

  const positionClass =
    cleanPath === '/join'
      ? 'my-3 max-w-[460px]'
      : 'fixed inset-x-3 z-40 bottom-[calc(4.5rem_+_env(safe-area-inset-bottom))] max-w-[520px] md:bottom-4';

  return (
    <aside
      aria-label={LIVE_ANALYTICS ? 'Website analytics choice' : 'Test site analytics choice'}
      data-trial-sensitive=""
      className={cn(
        'mx-auto rounded-[16px] border border-line bg-paper p-3.5 shadow-lg',
        positionClass,
      )}
    >
      <p className="font-extrabold font-head text-[0.9375rem] text-ink">
        {LIVE_ANALYTICS ? 'Help improve the club website?' : 'Help test how this site works?'}
      </p>
      <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
        With your permission, PostHog counts screens, button taps, time spent, scrolling and errors.
        {LIVE_ANALYTICS &&
          ' We share click positions and pointer movement on selected screens with PostHog in the US. You can say no and still use the club.'}{' '}
        {signedOut
          ? 'This choice covers signed-out activity. We’ll ask again after you sign in.'
          : 'A coded ID connects your visits across devices. You can turn this off in Settings.'}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setAnalyticsConsent('granted');
          }}
          className="min-h-[40px] rounded-[10px] bg-action px-3.5 py-2 font-bold text-[0.875rem] text-white hover:bg-action-hi"
        >
          {LIVE_ANALYTICS ? 'Allow analytics' : 'Allow test analytics'}
        </button>
        <button
          type="button"
          onClick={() => {
            setAnalyticsConsent('declined');
          }}
          className="min-h-[40px] rounded-[10px] border border-line bg-canvas px-3.5 py-2 font-bold text-[0.875rem] text-ink hover:bg-tint"
        >
          No thanks
        </button>
      </div>
    </aside>
  );
}

/** Persistent visible indicator with immediate Stop whenever masked playback is running. */
export function TrialRecordingIndicator() {
  const status = useSyncExternalStore(subscribeUiStatus, getUiStatusSnapshot, getUiStatusSnapshot);
  useLayoutEffect(() => {
    const runtime = getTrialRuntime();
    runtime.setRecordingControlMounted(true);
    return () => {
      runtime.setRecordingControlMounted(false);
    };
  }, []);
  if (!status.recordingActive) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-none items-center justify-center gap-2 border-line border-t bg-paper px-3 py-1.5"
    >
      <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-red-600" />
      <span className="font-bold text-[0.78125rem] text-ink">Masked test recording</span>
      <button
        type="button"
        onClick={() => {
          getTrialRuntime().stopReplayByUser();
        }}
        className="min-h-[44px] rounded-full bg-action px-2.5 py-1 font-bold text-[0.75rem] text-white hover:bg-action-hi"
      >
        Stop
      </button>
    </div>
  );
}

/**
 * Signed-in Settings card (Me -> Settings) with separate voluntary switches
 * for test analytics and geometry-only masked playback.
 */
export function TrialSettingsCard() {
  const pref = useChoice();
  const consent = useSyncExternalStore(subscribeTrialConsent, getTrialConsent, getTrialConsent);
  const status = useSyncExternalStore(subscribeUiStatus, getUiStatusSnapshot, getUiStatusSnapshot);
  // Always allow withdrawing an existing opt-in even if flags failed or kill_switch is on.
  const accountOn = ACCOUNT_CHOICE ? pref.choice === 'granted' : consent.analyticsAllowed;
  const analyticsDisabled =
    (ACCOUNT_CHOICE && pref.status !== 'ready') ||
    (!accountOn && (consent.privacySignal || status.killSwitch));
  const replayDisabled =
    consent.privacySignal ||
    !consent.analyticsAllowed ||
    (!consent.replayAllowed && status.killSwitch);

  return (
    <div className="space-y-2.5">
      <div className="rounded-[17px] border border-line bg-paper p-3.5">
        <div className="flex items-center gap-3.5">
          <div className="min-w-0 flex-1">
            <p className="font-extrabold font-head text-[0.96875rem] text-ink">
              {LIVE_ANALYTICS ? 'Website analytics' : 'Test site analytics'}
            </p>
            <p className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.45]">
              {ACCOUNT_CHOICE && pref.status === 'saving'
                ? 'Saving your choice…'
                : ACCOUNT_CHOICE && pref.status === 'loading'
                  ? 'Checking your choice…'
                  : consent.privacySignal
                    ? accountOn
                      ? 'Off in this browser because of its privacy settings. Turn off the switch to stop analytics on all devices.'
                      : 'Off because your browser sends Do Not Track or Global Privacy Control.'
                    : consent.analyticsAllowed
                      ? status.killSwitch
                        ? 'On for this account, currently paused. You can turn it off anytime.'
                        : 'On for this account. Sends broad screen counts, fixed actions, and timings to PostHog (US) using a coded ID.'
                      : LIVE_ANALYTICS
                        ? 'Off. Share visits, clicks, pointer positions and timings with PostHog in the US using a coded ID.'
                        : 'Off. Allow PostHog to measure visits, taps, scrolling and errors across your devices with a coded ID.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={accountOn}
            aria-label={LIVE_ANALYTICS ? 'Website analytics' : 'Test site analytics'}
            disabled={analyticsDisabled}
            data-target="small"
            onClick={() => {
              const choice = accountOn ? 'declined' : 'granted';
              if (ACCOUNT_CHOICE) saveChoice(choice, pref);
              else setAnalyticsConsent(choice);
            }}
            className={cn(
              'relative h-[30px] w-[52px] flex-none rounded-full transition-colors disabled:opacity-50',
              accountOn ? 'bg-action hover:bg-action-hi' : 'bg-line hover:bg-grey',
            )}
          >
            <span
              className={cn(
                'absolute top-[3px] h-6 w-6 rounded-full bg-paper transition-[left]',
                accountOn ? 'left-[25px]' : 'left-[3px]',
              )}
            />
          </button>
        </div>
      </div>

      {ACCOUNT_CHOICE && pref.status === 'error' && <ChoiceError />}
      {(!LIVE_ANALYTICS || status.replayServerAllowed || consent.replayAllowed) && (
        <div className="rounded-[17px] border border-line bg-paper p-3.5">
          <div className="flex items-center gap-3.5">
            <div className="min-w-0 flex-1">
              <p className="font-extrabold font-head text-[0.96875rem] text-ink">
                Masked test recording
              </p>
              <p className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.45]">
                {consent.privacySignal
                  ? 'Off while Do Not Track or Global Privacy Control is enabled.'
                  : !consent.analyticsAllowed
                    ? 'Requires analytics above. Private screens stay hidden.'
                    : consent.replayAllowed
                      ? status.replayServerAllowed
                        ? 'On for this session. Private screens, member text and images stay hidden. Recording resets on sign-out.'
                        : 'You opted in for this session. Recording is currently paused.'
                      : LIVE_ANALYTICS
                        ? 'Off. Record layout and interactions on Home and Events for this session. Text and images stay hidden. Tap Stop at any time.'
                        : 'Off. Share layout, button labels and interactions on Home, Events and organization pages this session. Member text and images stay hidden. Tap Stop at any time.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={consent.replayAllowed}
              aria-label="Masked test recording"
              disabled={replayDisabled}
              data-target="small"
              onClick={() => {
                const userId = getTrialAuthSession()?.userId ?? null;
                setReplayConsent(!consent.replayAllowed, userId);
              }}
              className={cn(
                'relative h-[30px] w-[52px] flex-none rounded-full transition-colors disabled:opacity-50',
                consent.replayAllowed ? 'bg-action hover:bg-action-hi' : 'bg-line hover:bg-grey',
              )}
            >
              <span
                className={cn(
                  'absolute top-[3px] h-6 w-6 rounded-full bg-paper transition-[left]',
                  consent.replayAllowed ? 'left-[25px]' : 'left-[3px]',
                )}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
