import { type ReactNode, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '@/lib/dialog-focus';
import { cn } from '@/lib/utils';

/**
 * A sheet that opens over a whole page: at the bottom on a phone, a centred
 * panel on a desktop. The heading and the children scroll; the footer stays.
 * Escape and the backdrop both close it.
 */
export function PageSheet({
  title,
  closeLabel,
  onClose,
  bodyClassName,
  footer,
  children,
}: {
  title: ReactNode;
  /** The backdrop's name. Not the footer button's: two controls with one name read as one. */
  closeLabel: string;
  onClose: () => void;
  /** For the scrolling part, such as the space under its last line. */
  bodyClassName?: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useDialogFocus(dialog, heading, onClose);

  return createPortal(
    <>
      <button
        type="button"
        aria-label={closeLabel}
        // Pointer only; a keyboard has Escape and the footer's buttons.
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 z-[80] bg-[rgba(10,20,35,.5)]"
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'sheet-above-keyboard fixed z-[81] flex flex-col bg-paper text-ink',
          'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-3xl shadow-[0_-14px_40px_rgba(10,20,35,.3)]',
          'lg:inset-x-auto lg:bottom-auto lg:top-1/2 lg:left-1/2 lg:max-h-[82dvh] lg:w-[520px]',
          'lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-3xl',
        )}
      >
        <div className={cn('flex-1 overflow-y-auto px-[18px] pt-5', bodyClassName)}>
          <h2
            id={titleId}
            ref={heading}
            tabIndex={-1}
            className="font-extrabold font-head text-[1.3125rem] text-ink tracking-[-0.01em] outline-none"
          >
            {title}
          </h2>
          {children}
        </div>
        <div className="flex-none border-line border-t px-[18px] pt-3 pb-6 lg:pb-4">{footer}</div>
      </div>
    </>,
    document.body,
  );
}

/** A sheet's footer: Cancel, and the button that does what the sheet is for. */
export function SheetActions({
  onCancel,
  onConfirm,
  confirmLabel,
  disabled,
  destructive = false,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel: string;
  disabled: boolean;
  destructive?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <button
        type="button"
        onClick={onCancel}
        className="min-h-[48px] rounded-xl bg-tint px-5 font-bold font-head text-[0.9375rem] text-emphasis transition-colors hover:bg-line"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={disabled}
        className={cn(
          'min-h-[48px] flex-1 rounded-xl px-5 font-bold font-head text-[0.9375rem] text-white transition-colors disabled:opacity-40',
          destructive ? 'bg-destructive-fill' : 'bg-action',
        )}
      >
        {confirmLabel}
      </button>
    </div>
  );
}

/** Why a sheet's change did not go through; nothing until there is a reason. */
export function SheetFailure({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="mt-3 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.875rem] text-destructive leading-[1.45]"
    >
      {message}
    </p>
  );
}
