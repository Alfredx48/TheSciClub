import { useEffect, useMemo, useRef } from 'react';
import { pageHidden } from '@/lib/page-return';

/** One trailing refresh per burst, with a different delay on each device.
 * New signals never postpone the first deadline. The normal return handler
 * covers changes missed in the background. No idle polling. */
export function useDeferredRefresh(refresh: () => void, minMs: number, spreadMs: number) {
  const latest = useRef(refresh);
  latest.current = refresh;
  const deferred = useMemo(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      if (timer !== undefined || pageHidden()) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          if (!pageHidden()) latest.current();
        },
        minMs + Math.random() * spreadMs,
      );
    };
    return Object.assign(schedule, { cancel });
  }, [minMs, spreadMs]);
  useEffect(() => deferred.cancel, [deferred]);
  return deferred;
}
