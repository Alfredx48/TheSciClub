import type { ReactNode } from 'react';
import { SMS_CONSENT_KINDS, SMS_CONSENT_RULES, SMS_CONSENT_YES } from '@/lib/sms-consent';

/**
 * The words beside the box for the club's texts, laid out to read at a
 * glance: the yes, what is texted as a list, then the rules
 * with `links` (the Terms and Privacy Policy) after them. The same words as
 * SMS_CONSENT, which is what is kept when the box is ticked.
 *
 * Inside a <label>, so spans, not a list element; the spaces between them
 * keep the checkbox's spoken name a sentence.
 */
export function SmsConsentWords({ links }: { links: ReactNode }) {
  return (
    <span className="block min-w-0">
      <span className="block font-semibold text-[0.875rem] text-ink leading-[1.4]">
        {SMS_CONSENT_YES}
      </span>{' '}
      <span className="mt-1.5 block space-y-1">
        {SMS_CONSENT_KINDS.map((kind) => (
          <span key={kind} className="flex gap-2 text-[0.8125rem] text-ink2 leading-[1.4]">
            <span aria-hidden="true" className="font-bold text-ink">
              •
            </span>
            <span>
              {kind.charAt(0).toUpperCase()}
              {kind.slice(1)}
            </span>{' '}
          </span>
        ))}
      </span>{' '}
      <span className="mt-2.5 block text-[0.8125rem] text-ink2 leading-[1.5]">
        {SMS_CONSENT_RULES} {links}
      </span>
    </span>
  );
}
