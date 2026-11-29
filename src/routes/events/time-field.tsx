import { useState } from 'react';
import { cn } from '@/lib/utils';
import { type Half, halfOf, withHalf } from '@/routes/events/event-draft';

/**
 * A time typed as somebody says it, with am and pm as two buttons beneath
 * (the owner, 2026-11-28): no switching the phone's keyboard to letters, and
 * no wheel, which a hand that cannot flick and a voice cannot turn. Typing
 * "6:30 pm" whole still works, and presses the button.
 *
 * Pressed before the time is typed, the choice waits and is added once it is.
 * `fallback` gives the half for a time left without one (an end after its
 * start), when the box is left.
 */
export function TimeField({
  id,
  label,
  labelClassName,
  value,
  onChange,
  placeholder,
  describedBy,
  invalid,
  fallback,
  className,
}: {
  id: string;
  label: string;
  labelClassName: string;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  describedBy: string;
  invalid: boolean;
  fallback?: () => Half | null;
  className: string;
}) {
  const [waiting, setWaiting] = useState<Half | null>(null);
  const typed = /\d/.test(value);
  const shown = halfOf(value) ?? (typed ? null : waiting);

  const settle = () => {
    if (!typed || halfOf(value)) return;
    const half = waiting ?? fallback?.() ?? null;
    if (half) onChange(withHalf(value, half));
  };
  const press = (half: Half) => {
    if (typed) onChange(withHalf(value, half));
    setWaiting(half);
  };

  return (
    <div className="min-w-[9em] flex-1">
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      <input
        id={id}
        value={value}
        inputMode="text"
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onBlur={settle}
        placeholder={placeholder}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        className={className}
      />
      {/* biome-ignore lint/a11y/useSemanticElements: two toggle buttons, as SegmentPills draws them. */}
      <div
        role="group"
        aria-label={`${label}: am or pm`}
        className="mt-1.5 grid grid-cols-2 gap-1.5"
      >
        {(['am', 'pm'] as const).map((half) => (
          <button
            key={half}
            type="button"
            aria-pressed={shown === half}
            onClick={() => {
              press(half);
            }}
            className={cn(
              'min-h-[44px] rounded-[11px] border-[1.6px] font-bold font-head text-[0.9375rem] transition-colors',
              shown === half
                ? 'border-action bg-action text-white hover:bg-action-hi'
                : 'border-line bg-paper text-ink hover:bg-tint',
            )}
          >
            {half}
          </button>
        ))}
      </div>
    </div>
  );
}
