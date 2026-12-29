/** The tri-pin pedal that holds a hand that cannot grip, on its crank. The public wiki's too. */
export function QuadFriendlyIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.9 18.2h16.2" strokeWidth={2.6} />
      <path d="M12 18.2v3.6h6.6" strokeWidth={2.2} />
      <path d="M4.8 16V6M19.2 16V6M12 16v-5.5" strokeWidth={4.2} />
      <circle cx="19" cy="21.8" r="1.9" fill="currentColor" stroke="none" />
    </svg>
  );
}
