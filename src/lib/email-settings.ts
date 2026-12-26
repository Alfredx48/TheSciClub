import { useCallback, useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';

/**
 * Which emails a member gets (20261202140000, the owner, 2026-12-02): each
 * one that can be switched off, on unless switched off on Me › Settings, where
 * every email's Unsubscribe link opens.
 *
 * The others are the member's own row, as Map visibility is; an administrator's
 * Monday email is admin_digest_set's (20261201140000). All of these is not
 * stored: it is on while every one is, and switches every one at once.
 *
 * An invitation by name is not here: it comes once per event, from somebody
 * who chose the member (the owner, 2026-12-02: "not let people turn off
 * event invites easily. These are from individuals").
 */

export type EmailKind = 'messages' | 'roundup' | 'reminders' | 'waiting' | 'digest';

const COLUMNS = {
  messages: 'email_messages',
  roundup: 'email_roundup',
  reminders: 'email_event_reminders',
  waiting: 'email_waiting',
} as const;

export type EmailSettings = Partial<Record<EmailKind, boolean>>;

/** All of these: on while every one shown is. */
export function allOn(settings: EmailSettings): boolean {
  return Object.values(settings).every(Boolean);
}

async function readDigest(): Promise<boolean> {
  const { data, error } = (await getSupabase().rpc('admin_digest_preview')) as {
    data: { optedOut?: unknown } | null;
    error: unknown;
  };
  return error ? true : data?.optedOut !== true;
}

async function writeSettings(userId: string, kinds: EmailKind[], on: boolean) {
  const values: Record<string, boolean> = {};
  for (const kind of kinds) {
    if (kind !== 'digest') values[COLUMNS[kind]] = on;
  }
  const supabase = getSupabase();
  const [member, digest] = await Promise.all([
    Object.keys(values).length ? supabase.from('members').update(values).eq('id', userId) : null,
    kinds.includes('digest') ? supabase.rpc('admin_digest_set', { p_on: on }) : null,
  ]);
  return member?.error ?? digest?.error;
}

export function useEmailSettings(userId: string | null, isAdmin: boolean) {
  const [settings, setSettings] = useState<EmailSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    const run = { cancelled: false };
    void (async () => {
      const { data, error: readError } = await getSupabase()
        .from('members')
        .select('email_messages, email_roundup, email_event_reminders, email_waiting')
        .eq('id', userId)
        .maybeSingle();
      const row = (readError ? null : data) as Record<string, unknown> | null;
      // A failure reads as on, the default, and the switches still work.
      const next: EmailSettings = {
        messages: row?.email_messages !== false,
        roundup: row?.email_roundup !== false,
        reminders: row?.email_event_reminders !== false,
        waiting: row?.email_waiting !== false,
      };
      if (isAdmin) next.digest = await readDigest();
      if (!run.cancelled) setSettings(next);
    })();
    return () => {
      run.cancelled = true;
    };
  }, [userId, isAdmin]);

  /** Switches the kinds given, all to `on`; on a failure, back as they were. */
  const set = useCallback(
    async (kinds: EmailKind[], on: boolean) => {
      if (!userId || !settings) return;
      setError(null);
      const before = settings;
      setSettings({ ...settings, ...Object.fromEntries(kinds.map((k) => [k, on])) });
      const failure = await writeSettings(userId, kinds, on);
      if (failure) {
        setSettings(before);
        setError(describeError(failure, 'That was not changed.'));
      }
    },
    [userId, settings],
  );

  return { settings, error, set };
}
