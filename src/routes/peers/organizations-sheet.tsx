import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '@/lib/dialog-focus';
import { MemberOrganizations } from '@/routes/admin/member-organizations';

/**
 * The club's administrators change which organizations somebody belongs to,
 * from the ••• on their profile. The owner, 2026-12-12: "People keep getting
 * added as members of The SCI Club when they should be members of Craig
 * Hospital", then "I actually want to be able to change their membership
 * through the three dot menu on the peers profile page."
 */
export function OrganizationsSheet({
  memberId,
  displayName,
  onChanged,
  onClose,
}: {
  memberId: string;
  displayName: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useDialogFocus(dialog, heading, onClose);

  return createPortal(
    <>
      <button
        type="button"
        aria-label="Close organizations"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 z-[80] bg-[rgba(10,20,35,.5)]"
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="sheet-above-keyboard fixed inset-x-0 bottom-0 z-[81] max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-paper p-5 text-ink shadow-xl md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:w-[420px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-3xl"
      >
        <h2
          id={titleId}
          ref={heading}
          tabIndex={-1}
          className="font-bold font-head text-lg outline-none"
        >
          {displayName}’s organizations
        </h2>
        <p className="mt-1 mb-4 text-ink2 text-sm">
          Only the club’s administrators can change these. {displayName} is not told.
        </p>
        <MemberOrganizations memberId={memberId} showLegend={false} onChanged={onChanged} />
        <button
          type="button"
          onClick={onClose}
          className="mt-5 min-h-11 w-full rounded-xl bg-tint font-semibold text-emphasis text-sm hover:bg-line"
        >
          Done
        </button>
      </div>
    </>,
    document.body,
  );
}
