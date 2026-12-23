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
