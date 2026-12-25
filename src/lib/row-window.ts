import { useCallback, useState } from 'react';

const PAGE = 24;

/**
 * The next rows bring a new `MoreRows` button, and focus on the old one would go with it, out of
 * the list (Shift+Tab into a list's end lands there). It goes to the last row that can take it, and
 * Tab from there to the new ones.
 */
function keepFocusInList() {
  const button = document.activeElement;
  if (!(button instanceof HTMLElement && button.matches('[data-more-rows]'))) return;
  const controls = [
    ...(button.parentElement?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled])',
    ) ?? []),
  ];
  controls[controls.indexOf(button) - 1]?.focus({ preventScroll: true });
}

/**
 * The first rows of a long list of people, and 24 more each time `MoreRows` asks, so that a list of
 * everybody in the club does not draw everybody at once. It starts over when `key` (the search)
 * changes. Somebody picked is always among them, in their place in the order, however far down;
 * and stays once let go, so that the box is still there to tick again.
 */
export function useRowWindow<Row extends { id: string }>(
  rows: Row[],
  key: string,
  picked: readonly string[] = [],
): { shown: Row[]; limit: number; more: () => void } {
  const [held, setHeld] = useState({ key, limit: PAGE });
  const limit = held.key === key ? held.limit : PAGE;
  const more = useCallback(() => {
    keepFocusInList();
    setHeld({ key, limit: limit + PAGE });
  }, [key, limit]);

  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set(picked));
  if (picked.some((id) => !kept.has(id))) setKept(new Set([...kept, ...picked]));

  return {
    shown: rows.filter((row, index) => index < limit || kept.has(row.id)),
    limit,
    more,
  };
}
