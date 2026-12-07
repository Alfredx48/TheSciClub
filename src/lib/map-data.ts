import { useCallback, useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import { onCalendarChanged, onDirectoryChanged, onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * What the map draws (20261025020000), read once per signed-in member and
 * kept in memory until sign-out. Nobody is placed finer than their city's
 * middle; an event is exact only when the database says so.
 */
export interface MapPoint {
  latitude: number;
  longitude: number;
}

export interface MapEvent extends MapPoint {
  id: string;
  /** False: placed at its city's middle. */
  exact: boolean;
}

export interface MapPeerCity extends MapPoint {
  city: string;
  state: string;
  memberIds: string[];
}

/** One of an organization's places (organization_places, 20261025015000). */
export interface MapOrganization extends MapPoint {
  placeId: string;
  /** The organization. */
  id: string;
  label: string | null;
  city: string;
  state: string;
  /** False: at its city's middle. */
  exact: boolean;
}

export interface MapContents {
  events: MapEvent[];
  peerCities: MapPeerCity[];
  organizations: MapOrganization[];
  /** The middle of the member's own city; null when it is not placed. */
  home: MapPoint | null;
}

export type MapDataStatus = 'loading' | 'ready' | 'error';

export interface MapData extends MapContents {
  status: MapDataStatus;
  /** The same object until the answer changes, for a map's sources. */
  contents: MapContents;
  /** Asks again after an error. */
  retry: () => void;
}

/** Which slice of map data a screen needs; each RPC is cached on its own. */
export type MapScope = 'all' | 'peers' | 'organizations';

/** An answer older than this is read again when the map is shown. */
export const MAP_FRESH_MS = 10 * 60_000;

const EMPTY: MapContents = { events: [], peerCities: [], organizations: [], home: null };

type SlotName = 'map_events' | 'map_peer_cities' | 'map_organizations' | 'map_home';
const ALL_SLOTS: readonly SlotName[] = [
  'map_events',
  'map_peer_cities',
  'map_organizations',
  'map_home',
];
const PEER_SLOTS: readonly SlotName[] = ['map_peer_cities', 'map_home'];
const ORG_SLOTS: readonly SlotName[] = ['map_organizations', 'map_home'];

function slotsFor(scope: MapScope): readonly SlotName[] {
  if (scope === 'peers') return PEER_SLOTS;
  if (scope === 'organizations') return ORG_SLOTS;
  return ALL_SLOTS;
}

interface Slot {
  read: Promise<Record<string, unknown>[]>;
  value?: Record<string, unknown>[];
  at?: number;
}

interface Held {
  userId: string;
  slots: Map<SlotName, Slot>;
  contents: MapContents;
}

let held: Held | null = null;
const staleListeners = new Set<() => void>();

onForgetSharedReads(() => {
  held = null;
});

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === 'string';

function pointOf(row: Record<string, unknown>): MapPoint | null {
  return isNumber(row.latitude) && isNumber(row.longitude)
    ? { latitude: row.latitude, longitude: row.longitude }
    : null;
}

async function rows(name: string): Promise<Record<string, unknown>[]> {
  const answer = await getSupabase().rpc(name);
  if (answer.error) throw new Error(answer.error.message);
  const data: unknown = answer.data;
  return Array.isArray(data)
    ? data.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
    : [];
}

/** Each row narrowed; one in an unexpected shape is left off the map. */
export function toMapContents(
  events: Record<string, unknown>[],
  peers: Record<string, unknown>[],
  organizations: Record<string, unknown>[],
  home: Record<string, unknown>[],
): MapContents {
  const contents: MapContents = { events: [], peerCities: [], organizations: [], home: null };
  for (const row of events) {
    const at = pointOf(row);
    if (at && isText(row.id))
      contents.events.push({ id: row.id, ...at, exact: row.exact === true });
  }
  for (const row of peers) {
    const at = pointOf(row);
    if (!at || !isText(row.city) || !isText(row.state) || !Array.isArray(row.member_ids)) continue;
    const memberIds = row.member_ids.filter(isText);
    if (memberIds.length > 0) {
      contents.peerCities.push({ city: row.city, state: row.state, ...at, memberIds });
    }
  }
  for (const row of organizations) {
    const at = pointOf(row);
    if (!at || !isText(row.id)) continue;
    // Before 20261025015000's places: one row per organization.
    contents.organizations.push({
      placeId: isText(row.place_id) ? row.place_id : row.id,
      id: row.id,
      label: isText(row.label) && row.label.trim() ? row.label : null,
      city: isText(row.city) ? row.city : '',
      state: isText(row.state) ? row.state : '',
      ...at,
      exact: row.exact === true,
    });
  }
  const first = home[0];
  contents.home = first ? pointOf(first) : null;
  return contents;
}

function rebuildContents(entry: Held): MapContents {
  entry.contents = toMapContents(
    entry.slots.get('map_events')?.value ?? [],
    entry.slots.get('map_peer_cities')?.value ?? [],
    entry.slots.get('map_organizations')?.value ?? [],
    entry.slots.get('map_home')?.value ?? [],
  );
  return entry.contents;
}

function readSlot(
  entry: Held,
  name: SlotName,
  refresh: boolean,
): Promise<Record<string, unknown>[]> {
  const existing = entry.slots.get(name);
  if (existing && !refresh) return existing.read;
  const read = rows(name);
  const slot: Slot = { read };
  if (existing?.value) {
    slot.value = existing.value;
    slot.at = existing.at ?? 0;
  }
  entry.slots.set(name, slot);
  read.then(
    (value) => {
      slot.value = value;
      slot.at = Date.now();
    },
    () => {
      if (held !== entry || entry.slots.get(name) !== slot) return;
      // A failed refresh keeps the last answer; a failed first read is not kept.
      if (slot.value) slot.read = Promise.resolve(slot.value);
      else entry.slots.delete(name);
    },
  );
  return read;
}

/** Reads only the slots missing or stale for `scope`, keeping earlier answers drawn until they land. */
function readMap(userId: string, scope: MapScope): Promise<MapContents> {
  if (held?.userId !== userId) {
    held = { userId, slots: new Map(), contents: EMPTY };
  }
  const entry = held;
  const now = Date.now();
  const pending = slotsFor(scope).map((name) => {
    const slot = entry.slots.get(name);
    const stale = slot?.value !== undefined && now - (slot.at ?? 0) > MAP_FRESH_MS;
    return readSlot(entry, name, stale);
  });
  return Promise.all(pending).then(() => rebuildContents(entry));
}

function markStale(names: readonly SlotName[]): void {
  if (!held) return;
  let changed = false;
  for (const name of names) {
    const slot = held.slots.get(name);
    if (slot) {
      slot.at = 0;
      changed = true;
    }
  }
  if (changed) {
    for (const notify of staleListeners) notify();
  }
}

// Stale, not forgotten: the last answer stays drawn until the new one lands.
onCalendarChanged(() => {
  markStale(ALL_SLOTS);
});
// Own city, show-on-map, or block changes move peer/home pins right away.
onDirectoryChanged(() => {
  markStale(PEER_SLOTS);
});

function hasScope(userId: string, scope: MapScope): boolean {
  if (held?.userId !== userId) return false;
  return slotsFor(scope).every((name) => held?.slots.get(name)?.value !== undefined);
}

function isStale(userId: string, scope: MapScope): boolean {
  if (held?.userId !== userId) return true;
  const now = Date.now();
  return slotsFor(scope).some((name) => {
    const slot = held?.slots.get(name);
    return slot?.value === undefined || now - (slot.at ?? 0) > MAP_FRESH_MS;
  });
}

interface Settled {
  status: MapDataStatus;
  contents: MapContents;
}

function knownFor(userId: string | null, scope: MapScope): Settled {
  if (userId && hasScope(userId, scope) && held) {
    return { status: 'ready', contents: held.contents };
  }
  return { status: 'loading', contents: EMPTY };
}

const same = (a: Settled, b: Settled) => a.status === b.status && a.contents === b.contents;

/**
 * Only a member asks; anyone else gets an empty map, which the database would
 * give them. While `active`, an answer over MAP_FRESH_MS old is read again
 * behind the one drawn, so a peer who left the map or a new block shows without
 * a reload; so is one found stale when the app comes back or the member updates
 * their city or map setting.
 */
export function useMapData(active = true, scope: MapScope = 'all'): MapData {
  const account = useAccount();
  const userId = account.status === 'member' ? account.userId : null;
  const waiting = account.status === 'loading';
  const [attempt, setAttempt] = useState(0);
  const [returned, setReturned] = useState(0);
  const [settled, setSettled] = useState<Settled>(() => knownFor(userId, scope));
  const settle = (next: Settled) => {
    setSettled((now) => (same(now, next) ? now : next));
  };

  useEffect(() => {
    if (!active) return;
    const bump = () => {
      setReturned((n) => n + 1);
    };
    const onShow = () => {
      if (document.visibilityState === 'visible') bump();
    };
    document.addEventListener('visibilitychange', onShow);
    staleListeners.add(bump);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      staleListeners.delete(bump);
    };
  }, [active]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` and `returned` are triggers to look again.
  useEffect(() => {
    if (!userId) {
      settle({ status: waiting ? 'loading' : 'ready', contents: EMPTY });
      return;
    }
    if (!active) return;
    const known = knownFor(userId, scope);
    settle(known);
    if (known.status === 'ready' && !isStale(userId, scope)) return;
    let cancelled = false;
    readMap(userId, scope).then(
      (contents) => {
        if (!cancelled) settle({ status: 'ready', contents });
      },
      () => {
        if (!cancelled && known.status !== 'ready') settle({ status: 'error', contents: EMPTY });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [userId, waiting, attempt, active, scope, returned]);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return { status: settled.status, contents: settled.contents, ...settled.contents, retry };
}
