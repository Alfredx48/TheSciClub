import type { ReactNode } from 'react';
import { SMS_CONSENT, SMS_CONSENT_YES } from '@/lib/sms-consent';

/**
 * The words beside the box for the club's texts: SMS_CONSENT, the sentence
 * kept when the box is ticked, as one paragraph with its yes in bold, then
 * `links` (the Terms and Privacy Policy). One paragraph keeps the box short
 * on small screens (the owner, 2026-12-06: "One paragraph is fine. We need
 * to save space for smaller screens").
 */
export function SmsConsentWords({ links }: { links: ReactNode }) {
  return (
    <span className="min-w-0 text-[0.8125rem] text-ink2 leading-[1.5]">
      <strong className="font-semibold text-ink">{SMS_CONSENT_YES}</strong>
      {SMS_CONSENT.slice(SMS_CONSENT_YES.length)} {links}
    </span>
  );
}
