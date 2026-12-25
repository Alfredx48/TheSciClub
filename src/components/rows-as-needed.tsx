import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { MoreRows } from '@/components/more-rows';

/**
 * A long list, `by` rows at a time: the next ones are drawn as the last come
 * near. Each lot holds the one after it, so more rows do not draw again those
 * already there. To start again from the first rows, give it another key.
 */
export function RowsAsNeeded<T>({
  items,
  from = 0,
  by,
  as: Row,
  label,
  children,
}: {
  items: readonly T[];
  from?: number;
  by: number;
  /** What a row is, for the button's own: `li` in a list. */
  as: 'li' | 'div';
  /** The button's words, such as "Show more members". */
  label: string;
  /** One row, with its key. */
  children: (item: T) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLElement | null>(null);
  const lastRow = useRef<Element | null>(null);
  const more = useCallback(() => {
    if (button.current?.contains(document.activeElement)) {
      lastRow.current = button.current.previousElementSibling;
    }
    setOpen(true);
  }, []);
  // The button goes as the rows come: focus on it moves to the first of them.
  useEffect(() => {
    if (!open) return;
    lastRow.current?.nextElementSibling?.querySelector<HTMLElement>('button, a[href]')?.focus();
    lastRow.current = null;
  }, [open]);

  const next = from + by;
  return (
    <>
      {items.slice(from, next).map(children)}
      {items.length <= next ? null : open ? (
        <RowsAsNeeded items={items} from={next} by={by} as={Row} label={label}>
          {children}
        </RowsAsNeeded>
      ) : (
        <Row
          ref={(element: HTMLElement | null) => {
            button.current = element;
          }}
        >
          <MoreRows more={more}>{label}</MoreRows>
        </Row>
      )}
    </>
  );
}
