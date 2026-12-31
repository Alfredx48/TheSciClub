import {
  Component,
  type ComponentType,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { afterFirstContent } from '@/lib/page-speed';
import { LIVE_ANALYTICS } from '@/lib/posthog';
import { whenIdle } from '@/lib/when-idle';
import type { SignupChoiceRef } from './choice-ui';

interface LoadedTrialRuntime {
  getTrialRuntime(): { onRouteChange(pathname: string): void };
}
let loadedRuntime: LoadedTrialRuntime | null = null;

function EmptyTrialFallback(): null {
  return null;
}

export class TrialErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

const LazySignupChoice =
  import.meta.env.VITE_POSTHOG_TRIAL === '1' && import.meta.env.VITE_LIVE_ANALYTICS !== '1'
    ? lazy(() => import('./choice-ui').then((m) => ({ default: m.SignupChoice })))
    : null;

export function TrialSignupChoice({ submit }: { submit: SignupChoiceRef }) {
  if (!LazySignupChoice) return null;
  return (
    <TrialErrorBoundary>
      <Suspense fallback={null}>
        <LazySignupChoice submit={submit} />
      </Suspense>
    </TrialErrorBoundary>
  );
}

const LazyConsentOverlay =
  (import.meta.env.VITE_POSTHOG_TRIAL === '1') !== (import.meta.env.VITE_LIVE_ANALYTICS === '1')
    ? lazy<ComponentType<{ pathname: string }>>(() =>
        import('@/lib/posthog/consent-ui')
          .then((m) => ({
            default: function TrialOverlay({ pathname }: { pathname: string }) {
              return <m.TrialConsentBanner pathname={pathname} />;
            },
          }))
          .catch(() => ({ default: EmptyTrialFallback })),
      )
    : null;

const TrialReady = createContext(false);
const LazyIndicator =
  (import.meta.env.VITE_POSTHOG_TRIAL === '1') !== (import.meta.env.VITE_LIVE_ANALYTICS === '1')
    ? lazy(() =>
        import('@/lib/posthog/consent-ui')
          .then((m) => ({ default: m.TrialRecordingIndicator }))
          .catch(() => ({ default: EmptyTrialFallback })),
      )
    : null;

// Reserve a row in the shell so Stop never covers the header or tab bar.
export function TrialRecordingRow() {
  const ready = useContext(TrialReady);
  if (!ready || !LazyIndicator) return null;
  return (
    <TrialErrorBoundary>
      <Suspense fallback={null}>
        <LazyIndicator />
      </Suspense>
    </TrialErrorBoundary>
  );
}

const LazySettingsCard =
  (import.meta.env.VITE_POSTHOG_TRIAL === '1') !== (import.meta.env.VITE_LIVE_ANALYTICS === '1')
    ? lazy<ComponentType>(() =>
        import('@/lib/posthog/consent-ui')
          .then((m) => ({
            default: function TrialSettingsLoaded() {
              return (
                <section aria-labelledby="trial-analytics-heading" className="order-7 mt-6">
                  <h2
                    id="trial-analytics-heading"
                    className="mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]"
                  >
                    {LIVE_ANALYTICS ? 'Privacy choices' : 'Test site trial'}
                  </h2>
                  <m.TrialSettingsCard />
                </section>
              );
            },
          }))
          .catch(() => ({ default: EmptyTrialFallback })),
      )
    : null;

/**
 * Deferred website analytics mount. Compiles to null in disabled builds
 * (inline import.meta.env check lets Vite dead-code-eliminate the dynamic imports).
 * Wrapped in an error boundary + rejected-import fallback so a blocked trial
 * chunk can never disrupt the app.
 */
export function TrialAnalyticsMount({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (
      !(
        (import.meta.env.VITE_POSTHOG_TRIAL === '1') !==
        (import.meta.env.VITE_LIVE_ANALYTICS === '1')
      )
    )
      return;
    let cancelled = false;
    let cancelIdle: (() => void) | null = null;
    void afterFirstContent(1500).then(() => {
      if (cancelled) return;
      cancelIdle = whenIdle(() => {
        if (cancelled) return;
        void import('@/lib/posthog/runtime')
          .then((m) => {
            if (cancelled) return;
            loadedRuntime = m;
            m.startTrialClient(window.location.pathname);
            setReady(true);
          })
          .catch(() => undefined);
      });
    });
    return () => {
      cancelled = true;
      cancelIdle?.();
    };
  }, []);

  // Run synchronously before paint so navigating onto a sensitive route stops
  // replay and heatmaps before the new DOM is painted or observed.
  useLayoutEffect(() => {
    if (
      !(
        (import.meta.env.VITE_POSTHOG_TRIAL === '1') !==
        (import.meta.env.VITE_LIVE_ANALYTICS === '1')
      ) ||
      !ready ||
      !loadedRuntime
    )
      return;
    loadedRuntime.getTrialRuntime().onRouteChange(pathname);
  }, [pathname, ready]);

  const overlay =
    ready && LazyConsentOverlay ? (
      <TrialErrorBoundary>
        <Suspense fallback={null}>
          <LazyConsentOverlay pathname={pathname} />
        </Suspense>
      </TrialErrorBoundary>
    ) : null;
  const join = pathname.replace(/\/+$/, '') === '/join';
  return (
    <JoinChoice.Provider value={join ? overlay : null}>
      {join ? null : overlay}
      <TrialReady.Provider value={ready}>{children}</TrialReady.Provider>
    </JoinChoice.Provider>
  );
}

const JoinChoice = createContext<ReactNode>(null);

/** Inside the scrolling content so the keyboard and sign-in controls stay clear. */
export function TrialJoinChoice() {
  return useContext(JoinChoice);
}

/** Lazy Settings section for Me -> Settings. Compiles to null when disabled. */
export function TrialSettingsSection() {
  if (
    !(
      (import.meta.env.VITE_POSTHOG_TRIAL === '1') !==
      (import.meta.env.VITE_LIVE_ANALYTICS === '1')
    ) ||
    !LazySettingsCard
  )
    return null;
  return (
    <TrialErrorBoundary>
      <Suspense fallback={null}>
        <LazySettingsCard />
      </Suspense>
    </TrialErrorBoundary>
  );
}
