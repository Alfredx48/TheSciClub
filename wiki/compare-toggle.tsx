import { Check, Plus } from 'lucide-react';
import { MOST, type Picked, toggle, usePicked } from './compare';

/** On a card's picture: adds it to what is compared side by side, or takes it off. */
export function CompareToggle({
  id,
  name,
  small = false,
}: {
  id: Picked;
  name: string;
  /** On a phone's small picture only the sign shows, not to cover it. */
  small?: boolean;
}) {
  const picked = usePicked();
  const on = picked.includes(id);
  const full = !on && picked.length >= MOST;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`Compare ${name}`}
      disabled={full}
      title={full ? `Compare up to ${MOST} at a time` : undefined}
      onClick={() => {
        toggle(id);
      }}
      className={`absolute top-2 left-2 z-10 flex min-h-11 items-center gap-1 rounded-full border ${small ? 'max-sm:min-w-11 max-sm:justify-center max-sm:px-0' : ''} px-3 font-bold text-[0.9375rem] shadow disabled:opacity-50 ${on ? 'border-navy bg-navy text-white' : 'border-line bg-paper text-emphasis hover:bg-tint'}`}
    >
      {on ? (
        <Check aria-hidden="true" className="h-4 w-4" />
      ) : (
        <Plus aria-hidden="true" className="h-4 w-4" />
      )}
      <span className={small ? 'max-sm:hidden' : ''}>{on ? 'Picked' : 'Compare'}</span>
    </button>
  );
}
