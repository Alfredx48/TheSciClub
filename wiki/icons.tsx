import type { ReactNode } from 'react';

export { QuadFriendlyIcon as QuadFriendly } from '../src/components/quad-friendly-icon';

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

/** A ball, peaks and a wave: somewhere with several sports. */
export function SeveralSports({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <circle cx="5.5" cy="8.5" r="3.5" />
      <path d="m11.5 12.5 4.5-8 2.6 4.4L20 7l2.5 5.5" />
      <path d="M2 18.5c1.7-1.8 3.3-1.8 5 0s3.3 1.8 5 0 3.3-1.8 5 0 3.3 1.8 5 0" />
    </Icon>
  );
}

/** Somebody on a sit-ski, going downhill with an outrigger. */
export function SitSkier({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <g transform="rotate(16 12 12)">
        <circle cx="9" cy="4.5" r="2.3" fill="currentColor" />
        <path d="m8.5 10 1 5.2h7" strokeWidth={3} />
        <path d="M9 10.5 3.8 15.5M12.5 15.5v4.5" />
        <path d="M3.5 20.3h14.7c1.5 0 2.5-.8 2.5-2.2" />
      </g>
    </Icon>
  );
}

/** A rider lying back between two big wheels, hands on the crank. Wider than the others, as tall. */
export function Handcycle({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      style={{ width: 'auto' }}
      viewBox="0 -6 60 41"
      fill="currentColor"
    >
      <circle cx="10.5" cy="18.5" r="8.6" fill="none" stroke="currentColor" strokeWidth="2.3" />
      <circle cx="49.5" cy="18.5" r="8.6" fill="none" stroke="currentColor" strokeWidth="2.3" />
      <circle cx="35.4" cy="7.6" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M35.6 7.7 51 15.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <circle cx="21.3" cy="5.4" r="4.7" />
      <path d="M21.7 12.3c2-.7 3.9.7 5.9 1.2 1.7.4 3.1-.1 4.3-1.2l1.9-2.2 1.6 1.2c-1.4 2.9-3.3 5.5-6.5 6-2.9.5-6.3-.5-7.9-2-1.1-1.1-.7-2.5.7-3Z" />
      <path d="M10.9 17.1c7 3.6 15 5 27 5.2 2.9 0 2.9 4 0 4.2-10.8.6-21-2.1-28.4-7.4-1.3-1-.1-2.7 1.4-2Z" />
      <path d="M33 16.2c4-1.3 8-1.7 11.6-.9l8.3 2.7c1.2.5.9 1.9-.4 1.8-5.5-.8-11-.6-16.6.9-3.8 1-6.2-3.2-2.9-4.5Z" />
    </svg>
  );
}
