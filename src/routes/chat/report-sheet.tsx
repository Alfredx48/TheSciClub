import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SheetGrip } from '@/components/sheet-grip';
import { REPORT_NOTE_MAX, reportNoteProblem, reportPreamble } from '@/lib/chat/reports';
import { describeThrown } from '@/lib/describe-error';
import { useDialogFocus } from '@/lib/dialog-focus';
import { cn } from '@/lib/utils';

/**
 * The sheet that asks whether to hand one post, or one message, over.
 *
 * A sheet, not a one-tap control, so the member reads what happens (not undoable, their name goes
 * with it) before it happens. The wording is `reportPreamble` in reports.ts, tested there.
 *
 * Not FilterSheetShell (Clear/Apply over live filters); it copies its geometry, three ways out
 * (close, backdrop, Escape) and `useDialogFocus`. Afterwards `ReportControl` moves focus to
 * "Reported". The note is optional, and on failure the sheet keeps the words, as the composer does.
 */
export function ReportSheet({
  kind,
  overPage = false,
  onCancel,
  onSend,
}: {
  kind: 'post' | 'message' | 'profile';
  /**
   * Fixed to the window, in a portal, for a page that is not a chat screen: a
   * profile scrolls, and the chat screens' relative frame is not there.
   */
  overPage?: boolean;
  onCancel: () => void;
  /** Resolves to null on success, or to a sentence to show. */
  onSend: (note: string) => Promise<string | null>;
}) {
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useDialogFocus(dialog, heading, onCancel);

  const noun = kind;
  const title = kind === 'profile' ? 'Report this member' : `Report this ${noun}`;
  // Over the page, it is held to the screen, so it ends at the keyboard (index.css);
  // within it, the app's frame already does.
  const place = overPage ? 'sheet-above-keyboard fixed' : 'absolute';
  const layer = overPage ? ['z-[80]', 'z-[81]'] : ['z-[70]', 'z-[71]'];
  const problem = reportNoteProblem(note);

  function send() {
    if (sending || problem) return;
    setSending(true);
    setFailure(null);
    void onSend(note.trim())
      .then((said) => {
        if (said) setFailure(said);
      })
      .catch((e: unknown) => {
        setFailure(describeThrown(e, 'That did not work.'));
      })
      .finally(() => {
        setSending(false);
      });
  }

  const sheet = (
    <>
      {/* Not "Cancel": two controls with one name read as one to a screen reader. */}
      <button
        type="button"
        aria-label="Close without reporting"
        // Pointer only; a keyboard has Escape and Cancel.
        tabIndex={-1}
        onClick={onCancel}
        className={cn('inset-0 bg-[rgba(10,20,35,.5)]', place, layer[0])}
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'flex flex-col bg-paper',
          place,
          layer[1],
          'inset-x-0 bottom-0 max-h-[88%] rounded-t-3xl shadow-[0_-14px_40px_rgba(10,20,35,.3)]',
          'lg:inset-x-auto lg:bottom-auto lg:top-1/2 lg:left-1/2 lg:max-h-[82%] lg:w-[520px]',
          'lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-3xl',
          'lg:shadow-[0_24px_60px_rgba(10,20,35,.35)]',
        )}
      >
        {/* A phone affordance; noise on a panel. */}
        <SheetGrip sheet={dialog} onClose={onCancel} />

        <div className="flex-1 overflow-y-auto px-[18px] pt-1 lg:pt-5">
          <h2
            id={titleId}
            ref={heading}
            tabIndex={-1}
            className="font-extrabold font-head text-[1.3125rem] text-ink tracking-[-0.01em] outline-none"
          >
            {title}
          </h2>
          {/* The promise, from reports.ts. Not written here. */}
          <p className="mt-2 text-[0.84375rem] text-ink2 leading-[1.55]">{reportPreamble(kind)}</p>

          <label
            htmlFor="report-note"
            className="mt-4 block font-extrabold font-head text-[0.71875rem] text-grey uppercase tracking-[0.13em]"
          >
            Anything to add
          </label>
          <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
            Optional. The {noun} itself goes either way.
          </p>
          <textarea
            id="report-note"
            value={note}
            rows={3}
            maxLength={REPORT_NOTE_MAX}
            placeholder="What made you report it"
            onChange={(event) => {
              setNote(event.target.value);
            }}
            // In em, so it grows at larger text sizes.
            className="mt-2 min-h-[5em] w-full resize-y rounded-[13px] border-[1.6px] border-line bg-canvas px-[13px] py-[10px] text-[0.9375rem] text-ink leading-[1.45] outline-none focus:border-emphasis focus:bg-paper"
          />
          {problem ? (
            <p role="alert" className="mt-1.5 text-[0.75rem] text-destructive leading-[1.45]">
              {problem}
            </p>
          ) : null}

          {failure ? (
            <p
              role="alert"
              className="mt-3 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
            >
              {failure} Nothing has been sent, and your words are still here.
            </p>
          ) : null}
        </div>

        <div className="flex flex-none items-center justify-between gap-2.5 border-line border-t px-[18px] pt-3 pb-6 lg:pb-4">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[48px] rounded-xl bg-tint px-5 font-bold font-head text-[0.9375rem] text-emphasis transition-colors hover:bg-line"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={send}
            disabled={sending || problem !== null}
            className="min-h-[48px] flex-1 rounded-xl bg-action px-5 font-bold font-head text-[0.9375rem] text-white transition-colors hover:bg-action-hi disabled:opacity-40"
          >
            {sending ? 'Sending…' : 'Send report'}
          </button>
        </div>
      </div>
    </>
  );
  return overPage ? createPortal(sheet, document.body) : sheet;
}
