import { useState } from 'react';
import { PageSheet, SheetActions, SheetFailure } from '@/components/page-sheet';
import { useAnnounce } from '@/lib/announce';
import { blockExplainer, blockMember } from '@/lib/blocks';
import { describeThrown } from '@/lib/describe-error';

/**
 * Asks before blocking, and says plainly what blocking does.
 */
export function BlockSheet({
  name,
  onCancel,
  onBlock,
}: {
  name: string;
  onCancel: () => void;
  /** Resolves to null on success, or to a sentence to show. */
  onBlock: () => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function block() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    onBlock()
      .then((said) => {
        if (said) setFailure(said);
      })
      .catch((e: unknown) => {
        setFailure(describeThrown(e, 'That did not work.'));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return (
    <PageSheet
      title={`Block ${name}?`}
      closeLabel="Close without blocking"
      onClose={onCancel}
      footer={
        <SheetActions
          onCancel={onCancel}
          onConfirm={block}
          confirmLabel={busy ? 'Blocking…' : `Block ${name}`}
          disabled={busy}
          destructive
        />
      }
    >
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[0.9375rem] text-ink2 leading-[1.5]">
        {blockExplainer(name).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <SheetFailure message={failure} />
    </PageSheet>
  );
}

/**
 * BlockSheet that does the block and says so: one for a profile's ••• and a
 * message's or post's, so the two cannot drift.
 */
export function BlockMemberSheet({
  memberId,
  name,
  onCancel,
  onBlocked,
}: {
  memberId: string;
  name: string;
  onCancel: () => void;
  onBlocked: () => void;
}) {
  const announce = useAnnounce();
  return (
    <BlockSheet
      name={name}
      onCancel={onCancel}
      onBlock={async () => {
        const result = await blockMember(memberId);
        if (!result.ok) return result.error;
        announce(`You blocked ${name}.`);
        onBlocked();
        return null;
      }}
    />
  );
}
