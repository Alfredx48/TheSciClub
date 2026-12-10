import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Failure } from '@/lib/describe-error';
import { readPages } from '@/lib/read-pages';
import { onDirectoryChanged, onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';
import type { Organization } from '@/types/domain';

/**
 * The organizations' descriptions, apart from the list of them.
 *
 * They were nearly half of every read of the directory (195 of 425 KB,
 * 2026-12-09), which many screens ask for only to draw a name or a logo. An
 * organization's page, the directory's search and sport filters, and the
 * editor are all that read them. So they are read on their own, when one of
 * those is open, and kept on the device for a day.
 */
export const DESCRIPTIONS_FOR_MS = 24 * 60 * 60_000;
const KEY = 'club:organization-descriptions';

interface Kept {
  at: number;
  byId: Record<string, string>;
}

// Undefined until the device has been looked at.
let kept: Kept | null | undefined;
let reading = false;
/** Counts the times they were forgotten, so a read from before is dropped. */
let generation = 0;
const listeners = new Set<() => void>();

function fromDevice(): Kept | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null;
    return typeof saved?.at === 'number' && typeof saved.byId === 'object' ? saved : null;
  } catch {
    return null;
  }
}

function current(): Kept | null {
  if (kept === undefined) kept = fromDevice();
  return kept;
}

function keep(next: Kept | null): void {
  kept = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // A full or blocked store: they are still held while the app is open.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** At sign-out, account change, pause, block, and when this device saves an organization. */
export function forgetOrganizationDescriptions(): void {
  generation += 1;
  reading = false;
  keep(null);
}
onForgetSharedReads(forgetOrganizationDescriptions);
onDirectoryChanged(forgetOrganizationDescriptions);

/** A failed read keeps what there was, and the next screen to open asks again. */
async function readAll(): Promise<void> {
  if (reading) return;
  reading = true;
  const started = generation;
  try {
    const { data, error } = await readPages<{ id: string; description: string | null }>(
      (from, to) =>
        getSupabase()
          .from('organization_directory')
          .select('id, description')
          .is('removed_at', null)
          .order('id')
          .range(from, to),
    );
    if (error || !data || started !== generation) return;
    keep({
      at: Date.now(),
      byId: Object.fromEntries(data.map((row) => [row.id, row.description ?? ''])),
    });
  } catch {
    // As an error above.
  } finally {
    if (started === generation) reading = false;
  }
}

/**
 * The organizations with their descriptions filled in, as soon as they are
 * here: at once from the device, otherwise a moment after the list.
 */
export function useWithDescriptions(organizations: Organization[]): Organization[] {
  const saved = useSyncExternalStore(subscribe, current);
  const wanted =
    organizations.length > 0 &&
    (!saved ||
      Date.now() - saved.at >= DESCRIPTIONS_FOR_MS ||
      // One added since they were read.
      organizations.some((o) => saved.byId[o.id] === undefined));

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new list is a new reason to try again.
  useEffect(() => {
    if (wanted) void readAll();
  }, [wanted, organizations]);

  return useMemo(
    () =>
      saved
        ? organizations.map((o) => {
            const description = saved.byId[o.id];
            return description === undefined ? o : { ...o, description };
          })
        : organizations,
    [organizations, saved],
  );
}

/**
 * One organization's description as the database has it now, for its editor.
 * Null when it could not be read.
 */
export async function readDescription(id: string): Promise<string | null> {
  try {
    const { data, error } = (await getSupabase()
      .from('organization_directory')
      .select('description')
      .eq('id', id)
      .maybeSingle()) as { data: { description: string | null } | null; error: Failure | null };
    return error || !data ? null : (data.description ?? '');
  } catch {
    return null;
  }
}
