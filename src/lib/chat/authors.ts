import { useEffect, useMemo, useState } from 'react';
import type { ChatAuthor } from '@/lib/chat/types';
import { toInjuryBand } from '@/lib/injury';
import { readInBatches } from '@/lib/read-pages';
import {
  holdFacesFresh,
  onDirectoryChanged,
  onFacesStale,
  onForgetSharedReads,
  onPhotoBroke,
} from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';
import { INJURY_STAGES, type InjuryType, injuryLabel } from '@/types/domain';

/**
 * Putting a name to somebody who wrote something.
 *
 * Not `browse_members`: that hides members off the directory or inactive, and their posts would
 * render as nobody. `chat_authors` has every member row, byline columns only. Its `hasProfile`
 * decides the /peers/:id link; never derive it client-side, or there are two directory rules.
 * A null author is a removed member ("Deleted member"), never looked up.
 *
 * Module-level cache on purpose, so moving between screens does not re-read the same rows. It is
 * re-read only when faces change (below). `resetChatAuthors()` also stops tests leaking fixtures.
 */

const cache = new Map<string, ChatAuthor>();
/** Ids asked for and answered with nothing: a member row that no longer exists.
 *  Remembered so a missing author is not re-requested on every render. */
const missing = new Set<string>();

export function resetChatAuthors(): void {
  cache.clear();
  missing.clear();
  stale.clear();
}
// At sign-out too: the next member on the phone reads authors as themselves.
onForgetSharedReads(resetChatAuthors);

// Kept authors to read again; drawn as they were until the read lands.
const stale = new Set<string>();
const authorWatchers = new Set<() => void>();
const tellAuthorWatchers = () => {
  for (const watcher of authorWatchers) watcher();
};
/** The ids each open screen draws, so a re-read asks for them all at once. */
const shownIds = new Map<symbol, string[]>();
let rereading = false;
function readAuthorsAgain(): void {
  for (const id of cache.keys()) stale.add(id);
  missing.clear();
  if (rereading) return;
  const ids = [...new Set([...shownIds.values()].flat())];
  if (ids.length === 0) return;
  // One read for every screen; each redraws from the cache once it lands.
  rereading = true;
  void fetchChatAuthors(ids)
    .then(() => {
      if (!ids.some((id) => stale.has(id))) tellAuthorWatchers();
    })
    .catch(() => undefined)
    .finally(() => {
      rereading = false;
    });
}
// A face changed: this device's own, another member's whose old file is gone,
// or the page shown again (shared-reads.ts).
onDirectoryChanged(readAuthorsAgain);
onPhotoBroke(readAuthorsAgain);
onFacesStale(readAuthorsAgain);

import { AUTHOR_COLUMNS } from '@/lib/chat/author-columns';

export { AUTHOR_COLUMNS };

export interface ChatAuthorRow {
  id: string;
  display_name: string;
  /** Optional: absent from a database before 20261012010000. */
  username?: string | null;
  photo_path: string | null;
  photo_alt: string | null;
  avatar_color: string | null;
  level_range: string | null;
  exact_level: string | null;
  /** Optional: absent from a database before 20261015000000. */
  injury_type?: string | null;
  condition_name?: string | null;
  /** Optional: absent from a database before 20261117040000. */
  injury_stage?: string | null;
  /** Optional: absent from a database before 20261118226000. */
  injury_band?: number | null;
  is_admin: boolean;
  has_profile: boolean;
}

function toAuthor(row: ChatAuthorRow): ChatAuthor {
  const injury = {
    injuryType: (row.injury_type ?? null) as InjuryType | null,
    conditionName: row.condition_name ?? null,
    exactLevel: row.exact_level,
    levelRange: row.level_range,
  };
  return {
    id: row.id,
    displayName: row.display_name,
    username: row.username ?? null,
    photoPath: row.photo_path,
    photoAlt: row.photo_alt,
    avatarColor: row.avatar_color,
    // The card's words (injuryLabel), a listed condition shortened for a byline.
    level: injuryLabel(injury, { short: true }),
    levelFull: injuryLabel(injury),
    stage: INJURY_STAGES.find((stage) => stage === row.injury_stage) ?? null,
    band: toInjuryBand(row.injury_band),
    injuryType: row.injury_type ?? null,
    isAdmin: row.is_admin,
    hasProfile: row.has_profile,
  };
}

/** Authors that came embedded in another read (Home's topics). */
export function rememberChatAuthors(
  rows: readonly ChatAuthorRow[],
  /**
   * Bylines kept on the device (lib/chat/device-cache.ts): only for authors
   * not read since, and stale, so the next screen to draw them reads them
   * once (their injury fields and directory link are not kept).
   */
  { keepKnown = false }: { keepKnown?: boolean } = {},
): void {
  let moved = false;
  for (const row of rows) {
    const before = cache.get(row.id);
    if (keepKnown && (before || missing.has(row.id))) continue;
    if (before && before.photoPath !== row.photo_path) moved = true;
    cache.set(row.id, toAuthor(row));
    if (keepKnown) stale.add(row.id);
    else stale.delete(row.id);
  }
  // A face changed in another read: open screens redraw it, reading nothing.
  if (moved) tellAuthorWatchers();
}

/**
 * Read a set of authors, whatever is not already known.
 *
 * Exported for the one caller that needs authors outside a component.
 */
export async function fetchChatAuthors(ids: string[]): Promise<Map<string, ChatAuthor>> {
  const wanted = [...new Set(ids)].filter(
    (id) => (!cache.has(id) || stale.has(id)) && !missing.has(id),
  );
  if (wanted.length > 0) {
    const { data, error } = await readInBatches<ChatAuthorRow>(wanted, (batch) =>
      getSupabase().from('chat_authors').select(AUTHOR_COLUMNS).in('id', batch),
    );
    // A failure leaves the ids uncached, so the next render tries again.
    if (!error) {
      const found = new Set((data ?? []).map((row) => row.id));
      for (const id of wanted) {
        stale.delete(id);
        // Read again and not there now: gone, as a first read would say.
        if (!found.has(id)) cache.delete(id);
      }
      for (const row of data ?? []) cache.set(row.id, toAuthor(row));
      for (const id of wanted) if (!cache.has(id)) missing.add(id);
    }
  }
  return new Map(cache);
}

/**
 * The authors behind a set of ids, as a map, filling in as they arrive.
 *
 * Callers pass whatever ids they have and read `byId.get(id) ?? null`, and
 * draw the name with `authorName` (./author-name.ts), which tells an id still being looked up
 * from a member who has gone.
 */
export function useChatAuthors(
  ids: (string | null)[],
  /** `read: false` draws only what is known and asks for nothing (yet). */
  { read = true }: { read?: boolean } = {},
): Map<string, ChatAuthor> {
  const [byId, setById] = useState<Map<string, ChatAuthor>>(() => new Map(cache));
  const [round, setRound] = useState(0);
  useEffect(() => {
    const watcher = () => {
      setRound((n) => n + 1);
    };
    authorWatchers.add(watcher);
    const release = holdFacesFresh();
    return () => {
      authorWatchers.delete(watcher);
      release();
    };
  }, []);

  // The identity of `ids` changes on every render of the caller, so the effect
  // is keyed on the ids themselves rather than on the array.
  const key = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort().join(',');

  useEffect(() => {
    // Not read yet (a kept copy unchecked): nobody counts as shown.
    if (!key || !read) return;
    const self = Symbol();
    shownIds.set(self, key.split(','));
    return () => {
      shownIds.delete(self);
    };
  }, [key, read]);

  useEffect(() => {
    if (!key || round < 0) return;
    if (!read) {
      setById(new Map(cache));
      return;
    }
    let live = true;
    void fetchChatAuthors(key.split(',')).then((map) => {
      if (live) setById(map);
    });
    return () => {
      live = false;
    };
  }, [key, round, read]);

  // Authors already known (remembered with the read that named them) are
  // drawn on the first render, not "…" until the effect has run.
  return useMemo(
    () =>
      key.split(',').some((id) => id && !byId.has(id) && cache.has(id)) ? new Map(cache) : byId,
    [byId, key],
  );
}
