import type { ReactNode } from 'react';

/** Drawn like lucide's icons, for the sports it has none for. */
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

/** Reclined seat, three wheels and a crank for the hands. */
export function Handcycle({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <circle cx="7.5" cy="17.5" r="3.5" />
      <path d="M4.2 20.6a3.5 3.5 0 0 1-.8-6.4" />
      <circle cx="19" cy="17.5" r="3.5" />
      <path d="M3 8l4.5 5H13l2 4.5h4l-3.5-11" />
      <path d="m12.5 8 6-3M12.5 6.3v3.4M18.5 3.3v3.4" />
    </Icon>
  );
}

/** The tri-pin pedal that holds a hand that cannot grip, on its crank. */
export function QuadFriendly({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M3.9 18.2h16.2" strokeWidth={2.6} />
      <path d="M12 18.2v3.6h6.6" strokeWidth={2.2} />
      <path d="M4.8 16V6M19.2 16V6M12 16v-5.5" strokeWidth={4.2} />
      <circle cx="19" cy="21.8" r="1.9" fill="currentColor" stroke="none" />
    </Icon>
  );
}
