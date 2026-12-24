import type { ReactNode } from 'react';

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-bold">{name}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

export function List({
  name,
  items = [],
}: {
  name: string;
  items?: readonly string[] | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mb-5 break-inside-avoid">
      <h3 className="font-bold text-[1.0625rem]">{name}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** What the tags on equipment mean, in a line under where they are shown (2026-12-23). */
export function TagNote({ quad, assist }: { quad?: boolean; assist?: boolean }) {
  if (!quad && !assist) return null;
  return (
    <p className="mt-3 max-w-[46rem] text-[0.9375rem] text-ink2">
      {assist && 'E-assist: a motor helps while you pedal. '}
      {quad && 'Quad friendly: usable by quadriplegics, often with special controls or grips.'}
    </p>
  );
}
