import { useEffect } from 'react';
import { noteShown } from '@/lib/app-errors';

/**
 * Count an error line each time it appears, for Admin › Errors (noteShown in
 * lib/app-errors.ts). `where` is the kind of control, "photos" or "send"; the
 * screen it was on is added there.
 */
export function useShownError(where: string, message: string | null | undefined): void {
  useEffect(() => {
    if (message) noteShown(where, message);
  }, [where, message]);
}
