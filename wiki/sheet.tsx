import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** A card over the page: from the foot of a phone, in the middle of a larger screen. */
export function Sheet({ title, onClose, children }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = box.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    // Escape closes it too; the press beside it is for a pointer.
    // biome-ignore lint/a11y/useKeyWithClickEvents: a dialog has Escape and a Close button.
    <dialog
      ref={box}
      aria-labelledby="sheet"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === box.current) box.current.close();
      }}
      className="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-3xl bg-paper p-0 text-ink shadow-xl backdrop:bg-black/40 sm:my-auto sm:max-w-[30rem] sm:rounded-3xl"
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-line border-b bg-paper py-2 pr-2 pl-5">
        <h2 id="sheet" className="py-2 font-bold text-[1.1875rem] leading-snug">
          {title}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => box.current?.close()}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint hover:bg-line"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
