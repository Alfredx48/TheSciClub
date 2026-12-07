import { useCallback, useEffect, useState } from 'react';
import { describeError, describeThrown } from '@/lib/describe-error';
import { toE164 } from '@/lib/phone';
import { getSupabase } from '@/lib/supabase';

/**
 * Texts from the club, only to members who said yes (20261129100000).
 *
 * The words beside the box are the consent carriers check, and the database
 * keeps them with the time. Change them here only, and with the Terms'
 * "Text messages" section, /text-messages and the Twilio campaign.
 */

export const SMS_PROGRAM = 'The SCI Club texts';

/**
 * The box shows the consent in three parts, so it reads at a glance: the yes,
 * what is texted as a list, and the carriers' rules in small print
 * (components/sms-consent-words.tsx). SMS_CONSENT is the same words as one
 * sentence, the text the database keeps.
 */
export const SMS_CONSENT_YES =
  'Yes, text me at this number from The SCI Club with updates that help me take part:';

export const SMS_CONSENT_KINDS = [
  'messages from members',
  'notifications I haven’t seen',
  'introductions to other members',
  'reminders for events I’m going to and to finish my profile',
] as const;

export const SMS_CONSENT_RULES =
  'Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP ' +
  'to stop at any time. Not required to be a member.';

export const SMS_CONSENT = `${SMS_CONSENT_YES} ${SMS_CONSENT_KINDS.slice(0, -1).join(', ')}, and ${
  SMS_CONSENT_KINDS[SMS_CONSENT_KINDS.length - 1]
}. ${SMS_CONSENT_RULES}`;

/** "+14085550112", the shape Twilio sends to, or null if not ten US digits. */
export function smsNumber(input: string): string | null {
  const stored = toE164(input);
  return stored ? `+${stored}` : null;
}

type Consent = { phone: string } | null;

export function useSmsConsent(userId: string | null) {
  // undefined while unknown, so neither button shows before it is read.
  const [consent, setConsent] = useState<Consent | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void getSupabase()
      .rpc('my_sms_consent')
      .then(({ data, error: readError }) => {
        if (cancelled) return;
        if (readError) {
          setConsent(null);
          setError(describeError(readError, 'Could not read your text settings.'));
          return;
        }
        const row = (Array.isArray(data) ? data[0] : null) as { phone?: unknown } | null;
        setConsent(typeof row?.phone === 'string' ? { phone: row.phone } : null);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const optIn = useCallback(async (phone: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const { error: writeError } = await getSupabase().rpc('sms_opt_in', {
        p_phone: phone,
        p_consent_text: SMS_CONSENT,
      });
      if (writeError) {
        setError(describeError(writeError, 'That was not saved.'));
        return false;
      }
      setConsent({ phone });
      return true;
    } catch (e) {
      setError(describeThrown(e, 'That was not saved.'));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const optOut = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const { error: writeError } = await getSupabase().rpc('sms_opt_out');
      if (writeError) setError(describeError(writeError, 'Texts were not stopped. Try again.'));
      else setConsent(null);
    } catch (e) {
      setError(describeThrown(e, 'Texts were not stopped. Try again.'));
    } finally {
      setBusy(false);
    }
  }, []);

  return { consent, busy, error, optIn, optOut };
}
