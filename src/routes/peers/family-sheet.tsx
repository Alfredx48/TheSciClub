import { useState } from 'react';
import { PageSheet, SheetActions, SheetFailure } from '@/components/page-sheet';
import { askFamilyLink, RELATION_CHOICES, RELATIONS, type Relation } from '@/lib/family';
import { cn } from '@/lib/utils';

/**
 * "Ana is my…": asks to link a member as family (src/lib/family.ts).
 */
export function FamilySheet({
  memberId,
  name,
  onCancel,
  onSent,
}: {
  memberId: string;
  name: string;
  onCancel: () => void;
  onSent: () => void;
}) {
  const [relation, setRelation] = useState<Relation | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function send() {
    if (busy || !relation) return;
    setBusy(true);
    setFailure(null);
    void askFamilyLink(memberId, relation).then((result) => {
      setBusy(false);
      if (result.ok) onSent();
      else setFailure(result.error);
    });
  }

  return (
    <PageSheet
      title={`Link ${name} as family`}
      closeLabel="Close without asking"
      onClose={onCancel}
      footer={
        <SheetActions
          onCancel={onCancel}
          onConfirm={send}
          confirmLabel={busy ? 'Asking…' : `Ask ${name}`}
          disabled={busy || !relation}
        />
      }
    >
      <p className="mt-2 text-[0.9375rem] text-ink2 leading-[1.5]">
        {name} is asked first. Once they say yes, members see you as family on both of your
        profiles. Either of you can remove it at any time.
      </p>
      <fieldset className="mt-4">
        <legend className="mb-2 font-bold text-[0.9375rem] text-ink">{name} is my…</legend>
        <div className="flex flex-col gap-2">
          {RELATIONS.map((value) => (
            <label
              key={value}
              className={cn(
                'flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-3.5 text-[0.9375rem]',
                relation === value ? 'border-emphasis bg-tint' : 'border-line',
              )}
            >
              <input
                type="radio"
                name="relation"
                value={value}
                checked={relation === value}
                onChange={() => {
                  setRelation(value);
                }}
                className="h-5 w-5 accent-[var(--color-action)]"
              />
              {RELATION_CHOICES[value]}
            </label>
          ))}
        </div>
      </fieldset>
      <SheetFailure message={failure} />
    </PageSheet>
  );
}
