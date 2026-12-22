import type { ReactNode } from 'react';

/** Drawn like lucide's icons, for the two sports it has none for. */
function Icon({ className, children }: { className?: string | undefined; children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function Horseshoe({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M5 21H3v-3l1-.5A13 13 0 0 1 3 12a9 9 0 0 1 18 0 13 13 0 0 1-1 5.5l1 .5v3h-5v-3a11 11 0 0 0 1-6 5 5 0 0 0-10 0 11 11 0 0 0 1 6v3Z" />
    </Icon>
  );
}

/** Crossed skis, turned up at the tips. */
export function Skis({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M3 5c1.5-2 3-2 4.5 0L20 21" />
      <path d="M21 5c-1.5-2-3-2-4.5 0L4 21" />
      <path d="m7 14 3.5 2.5M17 14l-3.5 2.5" />
    </Icon>
  );
}
