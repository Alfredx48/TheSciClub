import { createContext, lazy, Suspense, useCallback, useContext, useState } from 'react';

const DisplaySheet = lazy(() =>
  import('@/components/display-sheet-dialog').then((m) => ({ default: m.DisplaySheet })),
);

/**
 * The Display settings, one tap from Me (2026-10-20), in a sheet: the same
 * controls as Me → Settings. Every other screen reaches it by the button beside
 * "Skip to content" for a keyboard. Only Me has the button since 2026-10-22
 * (the owner); never a floating one, which would cover Send in a conversation.
 */

const DisplaySheetContext = createContext<(() => void) | null>(null);

/** Holds the sheet. Inside the app shell, which the sheet is positioned in. */
export function DisplaySheetProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => {
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  return (
    <DisplaySheetContext.Provider value={show}>
      {children}
      {open ? (
        <Suspense fallback={null}>
          <DisplaySheet onClose={close} />
        </Suspense>
      ) : null}
    </DisplaySheetContext.Provider>
  );
}

/** Opens the sheet. Does nothing outside a provider, as in a test. */
export function useOpenDisplaySheet(): () => void {
  return useContext(DisplaySheetContext) ?? noop;
}

function noop() {
  // No sheet to open.
}
