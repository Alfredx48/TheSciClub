import { lazy, Suspense, useSyncExternalStore } from 'react';
import { useAccount } from '@/lib/account';
import { debugState, subscribeDebug } from '@/lib/debug-log';

const DebugPanelView = lazy(() => import('@/components/debug-panel-view'));

/**
 * An administrator's debug mode (the owner, 2026-11-18): how long each
 * request on this screen took, and when. Lazy-loaded so ordinary members never
 * download the panel UI.
 *
 * Nothing for anybody else, whatever their browser's storage says.
 */
export function DebugPanel() {
  const { isAdmin } = useAccount();
  const state = useSyncExternalStore(subscribeDebug, debugState, debugState);
  if (!state.enabled || !isAdmin) return null;
  return (
    <Suspense fallback={null}>
      <DebugPanelView state={state} />
    </Suspense>
  );
}
