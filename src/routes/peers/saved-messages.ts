/**
 * The messages administrators saved for Create email on a member's page (the
 * owner, 2026-12-03; 20261203100000). They are the administrators' together;
 * saving under a name already there replaces it. Each keeps {first name},
 * {my name} and {profile link} to fill in (mentor-ask-email.ts).
 */

import { describeError } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';
import { CLUB_MESSAGE } from '@/routes/peers/mentor-ask-email';

export interface SavedMessage {
  id: string;
  name: string;
  subject: string;
  body: string;
  by: { id: string; name: string | null } | null;
  at: string;
}

/** What the editor starts with, or has open: a saved message, or the club's own (id null). */
export interface OpenMessage {
  id: string | null;
  name: string;
  subject: string;
  body: string;
}

export const CLUB_MESSAGE_NAME = 'Original message';

export const CLUB_OPEN: OpenMessage = { id: null, name: CLUB_MESSAGE_NAME, ...CLUB_MESSAGE };

/** Null when they cannot be read (a database before 20261203100000): no saving then. */
export async function fetchSavedMessages(): Promise<SavedMessage[] | null> {
  try {
    const { data, error } = (await getSupabase().rpc('admin_email_messages')) as {
      data: unknown;
      error: unknown;
    };
    if (error || !Array.isArray(data)) return null;
    return data.filter(
      (m: unknown): m is SavedMessage =>
        typeof m === 'object' &&
        m !== null &&
        typeof (m as SavedMessage).id === 'string' &&
        typeof (m as SavedMessage).name === 'string' &&
        typeof (m as SavedMessage).subject === 'string' &&
        typeof (m as SavedMessage).body === 'string',
    );
  } catch {
    return null;
  }
}

/** Create email starts with the message this administrator saved last, or the club's own. */
export function startingMessage(
  saved: readonly SavedMessage[] | null,
  me: string | null,
): OpenMessage {
  const mine = saved?.find((m) => m.by?.id === me);
  return mine
    ? { id: mine.id, name: mine.name, subject: mine.subject, body: mine.body }
    : CLUB_OPEN;
}

export async function saveMessage(
  name: string,
  subject: string,
  body: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { error } = await getSupabase().rpc('admin_email_message_save', {
      p_name: name.trim(),
      p_subject: subject,
      p_body: body,
    });
    return error
      ? { ok: false, error: describeError(error, 'The message was not saved. Try again.') }
      : { ok: true };
  } catch {
    return { ok: false, error: 'The message was not saved. Try again.' };
  }
}

export async function deleteSavedMessage(id: string): Promise<boolean> {
  try {
    const { error } = await getSupabase().rpc('admin_email_message_delete', { p_id: id });
    return !error;
  } catch {
    return false;
  }
}
