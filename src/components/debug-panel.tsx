import { lazy, Suspense, useSyncExternalStore } from 'react';
import { useAccount } from '@/lib/account';
import { debugState, subscribeDebug } from '@/lib/debug-log';

const DebugPanelView = lazy(() =>
  import('@/components/debug-panel-view').then((m) => ({ default: m.DebugPanelView })),
);

/**
 * An administrator's debug mode (the owner, 2026-11-18): how long each
 * request on this screen took, and when. A small pill in the top right corner of
 * every screen, opening a list with a bar for each request on one time line,
 * so what waited for what can be seen. Lib and switch: lib/debug-log.ts,
 * routes/me/debug-mode.tsx.
 *
 * Nothing for anybody else, whatever their browser's storage says; the panel UI
 * loads only when an administrator has debug mode turned on.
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
