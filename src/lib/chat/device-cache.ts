import type { ChatMessage } from '@/lib/chat/types';
import { onForgetSharedReads } from '@/lib/shared-reads';

/**
 * The newest messages of the conversations a member opened lately, kept on
 * the device (IndexedDB), so opening one again draws it at once and asks the
 * database only for what changed since (src/lib/chat/threads.ts).
 *
 * One member's at a time: every entry names its member, and touching the
 * store as anybody else first empties it of everybody else's. It is emptied
 * entirely at sign-out, at an account's deletion, on a pause or a block (lib/
 * shared-reads.ts, which the live channel's control frames and sign-out both
 * call), on blocking or unblocking somebody, and when the account is found not
 * to be an active member (lib/account.tsx). One conversation's entry goes when
 * the member leaves or deletes it, the database says they are no longer in it
 * (opening it, or the Chat list no longer listing it), or a removal in it is
 * heard while it is closed.
 *
 * Words and who wrote them only: no photographs' bytes and no signed
 * addresses (those expire; they are signed again as today), no reactions
 * (they change without moving any time, so they are read again), no roster
 * or read positions (the screen's phone-to-phone signals wait for the live
 * roster), no @names (read again as the words are drawn), and of each author
 * only what a byline draws: no injury or health fields, and no directory link
 * (both read again once the conversation opens).
 *
 * A wipe or a drop is stamped with a generation, a number the store counts
 * up inside the wipe's or drop's own transaction (no clock: a clock set back
 * cannot let anything through), and told to the app's other tabs
 * (BroadcastChannel). A save carries the generation the store stood at before
 * its vouching read started (`token()`, awaited before the read is asked
 * for), and is refused, inside the save's own transaction, if a wipe or a
 * drop of its conversation was stamped after it: in this tab or any other.
 * The store also carries a random instance id, made with it: a save for a
 * store since deleted and made again (a wipe that could not open it) is
 * refused, whatever its generation.
 *
 * Every failure reads as nothing kept: the app then opens a conversation as
 * it did before this existed. Private windows, a full disk and a WebView that
 * has no IndexedDB all land there.
 */

/** Conversations kept per member; the least recently saved goes first. */
export const KEEP_CONVERSATIONS = 10;
/** An entry not saved again within this long is not used, and is dropped. */
export const KEEP_FOR_MS = 24 * 60 * 60_000;
/** Bumped when what an entry holds changes shape: older entries are not used. */
export const KEPT_VERSION = 3;
/** The longest sign-out, leaving or blocking waits for the store. */
export const KEPT_SETTLE_MS = 800;
/** A save stamped this far ahead of the device's clock is not trusted. */
const SAVED_AHEAD_MS = 60_000;

/** What the header draws before the conversation's own read lands. */
export interface KeptHeader {
  id: string;
  kind: 'group' | 'direct';
  name: string | null;
  event_id: string | null;
  photo_path: string | null;
  memberCount: number;
  otherMemberId: string | null;
  notify: 'all' | 'mentions' | 'off';
}

/** A byline, and nothing more (no injury fields, no directory link). */
export interface KeptAuthor {
  id: string;
  display_name: string;
  username: string | null;
  photo_path: string | null;
  photo_alt: string | null;
  avatar_color: string | null;
  is_admin: boolean;
}

export interface KeptConversation {
  v: typeof KEPT_VERSION;
  member: string;
  thread: string;
  /** This device's clock when saved: only to let an entry age out. */
  savedAt: number;
  /**
   * A created_at (the server's clock) before which the screen had every
   * message whole when this was saved: its `trusted` point. A reopening reads
   * whatever was written, edited or removed since (less the slack).
   */
  from: string;
  /** More messages lie before the first kept. */
  earlier: boolean;
  header: KeptHeader;
  /** Oldest first; never a bubble still sending. */
  messages: ChatMessage[];
  authors: KeptAuthor[];
}

/**
 * Where the store stood when a vouching read started: its generation, and
 * this tab's own count of wipes and drops (heard from other tabs too).
 */
export interface KeptToken {
  gen: number;
  here: number;
  /** The store's instance id: another means it was deleted and made again. */
  instance: string;
}

interface Opening {
  token: KeptToken;
  entry?: KeptConversation;
}

export interface ConversationCache {
  open(member: string, thread: string): Promise<Opening | undefined>;
  read(member: string, thread: string): Promise<KeptConversation | undefined>;
  /**
   * Saved unless a wipe, or a drop of this conversation, was stamped after
   * `token` (taken as the read it holds started), here or in another tab.
   * No token (the store could not say where it stood): not saved.
   */
  write(
    entry: KeptConversation,
    token: KeptToken | undefined | Promise<KeptToken | undefined>,
  ): Promise<void>;
  /**
   * Where the store stands now: the token a save must carry. Awaited before
   * the read it vouches for is asked for: a wipe in another tab unheard here
   * that lands while the token is still being read would be counted in it.
   */
  token(): Promise<KeptToken | undefined>;
  /** One conversation, whoever's. */
  drop(thread: string): Promise<void>;
  /** Drops every conversation not named (the Chat list's read). */
  keepOnly(threads: readonly string[]): Promise<void>;
  /** Everything, everybody's. */
  wipe(): Promise<void>;
  /** Resolves once queued work is done (tests). */
  idle(): Promise<void>;
  /** Stops hearing other tabs (tests). */
  close(): void;
}

const STORE = 'conversations';
const META = 'meta';
/** The generation counter: counted up by every wipe and drop. */
const GEN = 'gen';
/** The generation of the last wipe. */
const WIPED = 'wiped';
/** Drops' stamps at or below this generation were let go: treated as stamped here. */
const FLOOR = 'floor';
/** A random id made with the store: a save for another instance is refused. */
const INSTANCE = 'instance';
const dropKey = (thread: string) => `drop|${thread}`;
const keyOf = (member: string, thread: string) => `${member}|${thread}`;
/** Drop stamps the store keeps; past this the oldest go, and FLOOR rises to them. */
const DROP_STAMPS = 200;
const DB_VERSION = 3;

/** `promise`, or nothing after `ms`: a store that hangs never holds anything up. */
export function settleWithin(promise: Promise<unknown>, ms = KEPT_SETTLE_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onerror = transaction.onabort = () => {
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    };
  });
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown) => value === null || typeof value === 'string';
const instanceOf = (value: unknown): string | undefined => {
  const id = isObject(value) ? value.id : undefined;
  return isText(id) && id !== '' ? id : undefined;
};
const newInstance = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
const genOf = (value: unknown): number => {
  const n = isObject(value) ? value.n : undefined;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

function usableMessage(value: unknown, thread: string): boolean {
  return (
    isObject(value) &&
    isText(value.id) &&
    value.threadId === thread &&
    isTextOrNull(value.authorId) &&
    isText(value.body) &&
    isText(value.createdAt) &&
    Array.isArray(value.attachments) &&
    value.attachments.every(isText) &&
    isTextOrNull(value.removedAt) &&
    isTextOrNull(value.editedAt) &&
    value.pending !== true
  );
}

function usableAuthor(value: unknown): boolean {
  return isObject(value) && isText(value.id) && isText(value.display_name);
}

function usableHeader(value: unknown, thread: string): boolean {
  return (
    isObject(value) &&
    value.id === thread &&
    (value.kind === 'group' || value.kind === 'direct') &&
    isTextOrNull(value.name) &&
    isTextOrNull(value.event_id) &&
    isTextOrNull(value.photo_path) &&
    typeof value.memberCount === 'number' &&
    isTextOrNull(value.otherMemberId) &&
    (value.notify === 'all' || value.notify === 'mentions' || value.notify === 'off')
  );
}

/** Whether a stored entry is whole, this member's, this conversation's and young enough. */
export function usable(
  entry: unknown,
  member: string,
  thread: string,
  now: number,
): entry is KeptConversation {
  if (!isObject(entry)) return false;
  return (
    entry.v === KEPT_VERSION &&
    entry.member === member &&
    entry.thread === thread &&
    isText(entry.from) &&
    Number.isFinite(Date.parse(entry.from)) &&
    typeof entry.savedAt === 'number' &&
    Number.isFinite(entry.savedAt) &&
    entry.savedAt - now <= SAVED_AHEAD_MS &&
    now - entry.savedAt < KEEP_FOR_MS &&
    typeof entry.earlier === 'boolean' &&
    usableHeader(entry.header, thread) &&
    Array.isArray(entry.messages) &&
    entry.messages.length > 0 &&
    entry.messages.every((m) => usableMessage(m, thread)) &&
    Array.isArray(entry.authors) &&
    entry.authors.every(usableAuthor)
  );
}

type Told = { k: 'wipe' } | { k: 'drop'; threads: string[] };

export function openConversationCache({
  name = 'club-conversations',
  idb = typeof indexedDB === 'undefined' ? undefined : indexedDB,
  keep = KEEP_CONVERSATIONS,
  now = () => Date.now(),
  tabs = true,
}: {
  name?: string;
  idb?: IDBFactory | undefined;
  keep?: number;
  /** Only ages entries out (savedAt); never decides what a wipe refuses. */
  now?: () => number;
  /** Tell and hear the app's other tabs (BroadcastChannel). */
  tabs?: boolean;
} = {}): ConversationCache {
  /*
   * This tab's own count of wipes and drops, made here or heard from another
   * tab: a save or a read refused here at once, without waiting for the
   * store (whose generations refuse it too, from any tab).
   */
  let here = 0;
  let wipedHere = 0;
  const droppedHere = new Map<string, number>();
  const refusedHere = (since: number, thread: string) =>
    wipedHere > since || (droppedHere.get(thread) ?? 0) > since;
  const noteWipe = () => {
    here += 1;
    wipedHere = here;
  };
  const noteDrop = (thread: string) => {
    here += 1;
    droppedHere.set(thread, here);
  };

  let channel: BroadcastChannel | null = null;
  if (tabs && typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(`${name}:stamps`);
      // Another tab's word, checked before it is taken.
      channel.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!isObject(data)) return;
        if (data.k === 'wipe') noteWipe();
        else if (data.k === 'drop' && Array.isArray(data.threads)) {
          for (const thread of data.threads as unknown[]) {
            if (isText(thread)) noteDrop(thread);
          }
        }
      };
      // Node's (tests) would otherwise keep the process up.
      (channel as unknown as { unref?: () => void }).unref?.();
    } catch {
      channel = null;
    }
  }
  const tell = (told: Told) => {
    try {
      channel?.postMessage(told);
    } catch {
      // The store's own generations still refuse the other tabs' saves.
    }
  };

  let opening: Promise<IDBDatabase | null> | undefined;
  let open: IDBDatabase | undefined;
  const forget = (db: IDBDatabase) => {
    if (open !== db) return;
    open = undefined;
    opening = undefined;
  };
  const database = () => {
    opening ??= new Promise<IDBDatabase | null>((resolve) => {
      // Answered once: an open that succeeds after it was given up on
      // (blocked, failed) closes, not left holding the database.
      let settled = false;
      // A failed or blocked open is tried again next time, not kept.
      const failed = () => {
        if (settled) return;
        settled = true;
        opening = undefined;
        resolve(null);
      };
      try {
        if (!idb) {
          settled = true;
          resolve(null);
          return;
        }
        const request = idb.open(name, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          // Older versions kept rosters, whole author rows, @names, or
          // clock stamps: gone, not carried.
          if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
          if (db.objectStoreNames.contains(META)) db.deleteObjectStore(META);
          const store = db.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('savedAt', 'savedAt');
          store.createIndex('member', 'member');
          store.createIndex('thread', 'thread');
          db.createObjectStore(META, { keyPath: 'key' }).put({ key: INSTANCE, id: newInstance() });
        };
        request.onsuccess = () => {
          const db = request.result;
          if (settled) {
            db.close();
            return;
          }
          settled = true;
          db.onversionchange = () => {
            db.close();
            forget(db);
          };
          db.onclose = () => {
            forget(db);
          };
          open = db;
          resolve(db);
        };
        request.onerror = failed;
        request.onblocked = failed;
      } catch {
        failed();
      }
    });
    return opening;
  };

  const withDb = async <T>(task: (db: IDBDatabase) => Promise<T>): Promise<T | undefined> => {
    for (let attempt = 0; ; attempt++) {
      const db = await database();
      if (!db) return undefined;
      try {
        return await task(db);
      } catch (error) {
        if (attempt > 0 || (error as { name?: unknown } | null)?.name !== 'InvalidStateError') {
          throw error;
        }
        forget(db);
      }
    }
  };

  /*
   * Everything goes through one queue, reads included, so a read asked after
   * a wipe never sees what the wipe removes.
   */
  let pending: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(run: () => Promise<T>): Promise<T | undefined> => {
    const next = pending.then(run).catch(() => undefined);
    pending = next;
    return next;
  };
  const queue = <T>(task: (db: IDBDatabase) => Promise<T>) => enqueue(() => withDb(task));

  // Another member's entries out, then `then` (the rest of the transaction):
  // one cursor at a time, so none of theirs counts toward `keep`.
  // (No IDBKeyRange: a WebView or a test's IndexedDB may give only the factory.)
  const othersOut = (store: IDBObjectStore, member: string, then?: () => void) => {
    const cursor = store.index('member').openCursor();
    cursor.onsuccess = () => {
      const at = cursor.result;
      if (!at) {
        then?.();
        return;
      }
      if (at.key !== member) at.delete();
      at.continue();
    };
  };

  /**
   * The next generation, stamped on `keys` (and the counter), in `meta`'s
   * transaction; `then` once it is.
   */
  const stamp = (meta: IDBObjectStore, keys: readonly string[], then?: (gen: number) => void) => {
    const got = meta.get(GEN);
    got.onsuccess = () => {
      const gen = genOf(got.result) + 1;
      meta.put({ key: GEN, n: gen });
      for (const key of keys) meta.put({ key, n: gen });
      then?.(gen);
    };
  };

  // Past DROP_STAMPS drop stamps, the oldest go and FLOOR rises to them.
  const pruneDrops = (meta: IDBObjectStore) => {
    const drops: { key: string; n: number }[] = [];
    const cursor = meta.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (row) {
        const value = row.value as { key: string };
        if (value.key.startsWith('drop|')) drops.push({ key: value.key, n: genOf(value) });
        row.continue();
        return;
      }
      if (drops.length <= DROP_STAMPS) return;
      drops.sort((a, b) => a.n - b.n);
      const out = drops.slice(0, drops.length - DROP_STAMPS);
      for (const { key } of out) meta.delete(key);
      const floor = meta.get(FLOOR);
      floor.onsuccess = () => {
        const highest = Math.max(genOf(floor.result), ...out.map(({ n }) => n));
        meta.put({ key: FLOOR, n: highest });
      };
    };
  };

  // A blocked or failed wipe must survive reload. Only the transaction
  // that owns this marker may clear it after committing.
  const owed = `club:wipe:${name}`;
  let disabled = false;
  const unsafe = () => {
    try {
      return disabled || localStorage.getItem(owed) !== null;
    } catch {
      return true;
    }
  };
  // The saved page and its permission to write must come from one snapshot.
  // Capture this tab's stamp before joining the queue, including on a cache miss.
  async function snapshot(target?: {
    member: string;
    thread: string;
  }): Promise<Opening | undefined> {
    if (unsafe()) return undefined;
    const asked = here;
    const found = await queue(async (db) => {
      const tx = db.transaction(target ? [META, STORE] : META);
      const meta = tx.objectStore(META);
      const gen = meta.get(GEN);
      const instance = meta.get(INSTANCE);
      const store = target ? tx.objectStore(STORE) : undefined;
      const entry = store && target ? store.get(keyOf(target.member, target.thread)) : undefined;
      const index = store?.index('member');
      const all = index?.count();
      const mine = target ? index?.count(target.member) : undefined;
      await finished(tx);
      const id = instanceOf(instance.result);
      if (!id) {
        // Legacy databases have no instance. Recheck under the write lock
        // and discard the earlier snapshot instead of pairing it with a new token.
        const init = db.transaction(META, 'readwrite');
        const records = init.objectStore(META);
        const version = records.get(GEN);
        const current = records.get(INSTANCE);
        let created: string | undefined;
        current.onsuccess = () => {
          created = instanceOf(current.result);
          if (!created) {
            created = newInstance();
            records.put({ key: INSTANCE, id: created });
          }
        };
        await finished(init);
        return created
          ? {
              token: { gen: genOf(version.result), here: asked, instance: created },
              value: undefined,
            }
          : undefined;
      }
      if (target && all && mine && all.result > mine.result) {
        const clean = db.transaction(STORE, 'readwrite');
        othersOut(clean.objectStore(STORE), target.member);
        await finished(clean);
      }
      return {
        token: { gen: genOf(gen.result), here: asked, instance: id },
        value: entry?.result as unknown,
      };
    });
    if (!found || unsafe() || (target && refusedHere(asked, target.thread))) return undefined;
    return target && usable(found.value, target.member, target.thread, now())
      ? { token: found.token, entry: stripKey(found.value) }
      : { token: found.token };
  }

  const cache: ConversationCache = {
    open(member, thread) {
      return snapshot({ member, thread });
    },
    async token() {
      return (await snapshot())?.token;
    },
    async read(member, thread) {
      return (await snapshot({ member, thread }))?.entry;
    },
    async write(entry, token) {
      const held = await token;
      if (unsafe() || !held || refusedHere(held.here, entry.thread)) return;
      await queue(async (db) => {
        if (unsafe() || refusedHere(held.here, entry.thread)) return;
        // One transaction, a step at a time: the generations checked, another
        // member's entries out, this one in, then the oldest past `keep` (or
        // too old) out.
        const transaction = db.transaction([STORE, META], 'readwrite');
        const store = transaction.objectStore(STORE);
        const meta = transaction.objectStore(META);
        const gen = meta.get(GEN);
        const wiped = meta.get(WIPED);
        const floor = meta.get(FLOOR);
        const instance = meta.get(INSTANCE);
        const list = meta.get('list');
        const dropped = meta.get(dropKey(entry.thread));
        dropped.onsuccess = () => {
          if (
            // The store was made again since the token (deleted at a wipe).
            instanceOf(instance.result) !== held.instance ||
            genOf(gen.result) < held.gen ||
            (genOf(list.result) > held.gen &&
              !(list.result as { threads: string[] }).threads.includes(entry.thread)) ||
            genOf(wiped.result) > held.gen ||
            genOf(floor.result) > held.gen ||
            genOf(dropped.result) > held.gen
          ) {
            transaction.abort();
            return;
          }
          othersOut(store, entry.member, () => {
            const put = store.put({ ...entry, key: keyOf(entry.member, entry.thread) });
            put.onsuccess = () => {
              const at = now();
              let kept = 0;
              const cursor = store.index('savedAt').openCursor(null, 'prev');
              cursor.onsuccess = () => {
                const row = cursor.result;
                if (!row) return;
                const savedAt = (row.value as { savedAt: number }).savedAt;
                kept += 1;
                if (kept > keep || at - savedAt >= KEEP_FOR_MS) row.delete();
                row.continue();
              };
            };
          });
        };
        try {
          await finished(transaction);
        } catch {
          // Refused: nothing was written.
        }
      });
    },
    async drop(thread) {
      noteDrop(thread);
      tell({ k: 'drop', threads: [thread] });
      const removed = await queue(async (db) => {
        const transaction = db.transaction([STORE, META], 'readwrite');
        const store = transaction.objectStore(STORE);
        const meta = transaction.objectStore(META);
        const cursor = store.index('thread').openCursor(thread);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          row.delete();
          row.continue();
        };
        stamp(meta, [dropKey(thread)], () => {
          pruneDrops(meta);
        });
        await finished(transaction);
        return true;
      });
      if (!removed) await cache.wipe();
    },
    async keepOnly(threads) {
      const keeping = new Set(threads);
      const removed = await queue(async (db) => {
        const out: string[] = [];
        const transaction = db.transaction([STORE, META], 'readwrite');
        // Include first saves still in flight, even when no row exists yet.
        const list = transaction.objectStore(META);
        stamp(list, [], (n) => list.put({ key: 'list', n, threads }));
        const store = transaction.objectStore(STORE);
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) {
            // A save of one of these, its read out before now, is refused.
            if (out.length > 0) {
              const meta = transaction.objectStore(META);
              stamp(meta, out.map(dropKey), () => {
                pruneDrops(meta);
              });
            }
            return;
          }
          const thread = (row.value as { thread?: unknown }).thread;
          if (!isText(thread) || !keeping.has(thread)) {
            row.delete();
            if (isText(thread)) {
              out.push(thread);
              noteDrop(thread);
            }
          }
          row.continue();
        };
        await finished(transaction);
        if (out.length > 0) tell({ k: 'drop', threads: out });
        return true;
      });
      if (!removed) await cache.wipe();
    },
    async wipe() {
      const mark = newInstance();
      try {
        localStorage.setItem(owed, mark);
      } catch {
        disabled = true;
      }
      const done = () => {
        if (localStorage.getItem(owed) === mark) localStorage.removeItem(owed);
      };
      noteWipe();
      tell({ k: 'wipe' });
      await enqueue(async () => {
        const db = await database();
        if (!db) {
          // Not opened (a failed or blocked open): the whole database goes.
          if (idb) await settleWithin(finishedRequest(idb.deleteDatabase(name)).then(done));
          return;
        }
        await withDb(async (live) => {
          const transaction = live.transaction([STORE, META], 'readwrite');
          transaction.objectStore(STORE).clear();
          const meta = transaction.objectStore(META);
          const got = meta.get(GEN);
          const instance = meta.get(INSTANCE);
          instance.onsuccess = () => {
            const gen = genOf(got.result) + 1;
            const id = instanceOf(instance.result) ?? newInstance();
            // Every drop stamp goes: the wipe's is above them all.
            const cleared = meta.clear();
            cleared.onsuccess = () => {
              meta.put({ key: GEN, n: gen });
              meta.put({ key: WIPED, n: gen });
              meta.put({ key: INSTANCE, id });
            };
          };
          await finished(transaction);
          done();
        });
      });
    },
    async idle() {
      await pending;
    },
    close() {
      if (channel) {
        channel.onmessage = null;
        channel.close();
        channel = null;
      }
    },
  };
  if (unsafe() && idb) void cache.wipe();
  return cache;
}

function finishedRequest(request: IDBOpenDBRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve();
    };
    request.onerror = request.onblocked = () => {
      reject(new Error('Could not clear conversations'));
    };
  });
}

function stripKey(found: KeptConversation): KeptConversation {
  const { key: _key, ...entry } = found as KeptConversation & { key?: string };
  return entry;
}

let shared: ConversationCache | null = null;

/** The app's one store, opened on first use. */
export function keptConversations(): ConversationCache {
  shared ??= openConversationCache();
  return shared;
}

/** For tests: a store of their own (a fake IndexedDB), or none to go back. */
export function setKeptConversationsForTest(cache: ConversationCache | null): void {
  shared = cache;
}

/** For tests: an entry of one message, as a screen would save it. */
export function keptForTest(member: string, thread: string): KeptConversation {
  const at = new Date().toISOString();
  return {
    v: KEPT_VERSION,
    member,
    thread,
    savedAt: Date.now(),
    from: at,
    earlier: false,
    header: {
      id: thread,
      kind: 'direct',
      name: null,
      event_id: null,
      photo_path: null,
      memberCount: 2,
      otherMemberId: null,
      notify: 'all',
    },
    messages: [
      {
        id: 'kept',
        threadId: thread,
        authorId: member,
        body: 'Kept on the device',
        attachments: [],
        createdAt: at,
        removedAt: null,
        removedByAdmin: false,
        editedAt: null,
        replyTo: null,
        notice: null,
        linkPreview: null,
        sharedPostId: null,
      },
    ],
    authors: [],
  };
}

/** Every conversation kept on this device, everybody's; waits at most KEPT_SETTLE_MS. */
export function forgetKeptConversations(): Promise<void> {
  return settleWithin(keptConversations().wipe());
}

/** One conversation kept on this device; waits at most KEPT_SETTLE_MS. */
export function forgetKeptConversation(threadId: string): Promise<void> {
  return settleWithin(keptConversations().drop(threadId));
}

// Sign-out, a pause, a block, another member: whatever screens held goes,
// and with it what the device kept.
onForgetSharedReads(() => {
  void forgetKeptConversations();
});

/*
 * Whether a kept copy may be drawn before the database has said anything:
 * not offline (a paused member must not read what they kept), and not after
 * any time away longer than the caller's limit until the account has been
 * read again by a read started after the last return (lib/account.tsx tells
 * memberConfirmed). A time away is the longer of the monotonic clock's
 * (performance.now) and the wall clock's: a clock set back changes nothing,
 * and a monotonic clock that stood still while the device slept does not
 * hide a long time away.
 */
const monotonic = () =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
const clocks = () => ({ mono: monotonic(), wall: Date.now() });
let hiddenAt: { mono: number; wall: number } | null =
  typeof document !== 'undefined' && document.visibilityState === 'hidden' ? clocks() : null;
// The longest time away since the account was last confirmed: only ever
// grows (a later short hide does not hide an earlier long one) until then.
let longestAway = 0;
// Returns to the app counted: a confirmation from a read started before the
// latest return does not count.
let returns = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt ??= clocks();
      return;
    }
    if (hiddenAt !== null) {
      const back = clocks();
      longestAway = Math.max(longestAway, back.mono - hiddenAt.mono, back.wall - hiddenAt.wall);
      returns += 1;
    }
    hiddenAt = null;
  });
}

/** Taken as the account's read starts: handed back to memberConfirmed. */
export function keptDrawEpoch(): number {
  return returns;
}

/**
 * The account's own read answered: an active member. Counts only for a read
 * started (`epoch`, keptDrawEpoch) since the latest return to the app.
 */
export function memberConfirmed(epoch: number): void {
  if (epoch !== returns || hiddenAt !== null) return;
  longestAway = 0;
}

/** May the kept copy be drawn now? `longAway`: after time away past it, the account is read first. */
export function mayDrawKept(longAway: number): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  return longestAway <= longAway;
}

/** For tests: as on a fresh start. */
export function resetKeptDrawingForTest(): void {
  hiddenAt = null;
  longestAway = 0;
  returns = 0;
}

/*
 * Conversations open on a screen in this tab: a removal heard for one of the
 * others (closed here) drops its kept copy, which would otherwise show the
 * removed words until it is opened and checked.
 */
const onScreen = new Map<string, number>();

/** While a conversation is on screen here; returns the way to stop. */
export function holdOnScreen(threadId: string): () => void {
  onScreen.set(threadId, (onScreen.get(threadId) ?? 0) + 1);
  return () => {
    const left = (onScreen.get(threadId) ?? 1) - 1;
    if (left > 0) onScreen.set(threadId, left);
    else onScreen.delete(threadId);
  };
}

/**
 * A chat_messages frame from the live channel (lib/chat/live-broadcast.ts).
 * A removal, or a change sent as its id alone (which may be one), in a
 * conversation not on screen here drops what the device kept of it.
 */
export function heardMessageFrame(event: string, record: Record<string, unknown> | undefined) {
  if (event !== 'UPDATE' || !record) return;
  const thread = record.thread_id;
  if (!isText(thread) || onScreen.has(thread)) return;
  const removal = !('removed_at' in record) || record.removed_at !== null;
  if (removal) void keptConversations().drop(thread);
}
