// One entry per unconfirmed draft on this device. Never persist message text,
// file contents or URLs. Match a retry after reload by the exact input.
export const UNCONFIRMED_SEND =
  'We couldn’t confirm delivery. Check the conversation before sending again.';
const prefix = 'club:pending-send:';
const memory = new Map<string, string>();
let generation = 0;
export function forgetPendingSends() {
  generation++;
  memory.clear();
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
  } catch {
    /* Storage disabled. */
  }
}

// The identity belongs to the draft, not to its words. A second "Thanks"
// after clearing the composer is a new message even after an uncertain send.
export function draftIdentity(key: string) {
  const slot = prefix + 'draft:' + key;
  const cached = memory.get(slot);
  if (cached) return cached;
  let id: string = crypto.randomUUID();
  try {
    id = localStorage.getItem(slot) ?? id;
    localStorage.setItem(slot, id);
  } catch {
    /* Private tab. */
  }
  memory.set(slot, id);
  return id;
}
export function discardIdentity(key?: string) {
  if (!key) return;
  const slot = prefix + 'draft:' + key;
  memory.delete(slot);
  try {
    localStorage.removeItem(slot);
  } catch {
    /* Private tab. */
  }
}

async function digest(value: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
export async function pendingSend(input: unknown[], files: File[] = []) {
  const at = generation;
  const raw = JSON.stringify(input);
  const persistent = typeof crypto.subtle !== 'undefined';
  const parts: string[] = [];
  for (const file of files) {
    if (!persistent) break;
    try {
      parts.push(await digest(await file.arrayBuffer()));
    } catch {
      throw new Error(
        `${file.name || 'A photograph'} could not be read. Take it out and add it again.`,
      );
    }
  }
  if (!persistent && files.length)
    throw new Error('A secure connection is required to send photos.');
  const key =
    prefix +
    (persistent
      ? await digest(new TextEncoder().encode(JSON.stringify([raw, parts])).buffer)
      : raw);
  const current = () => generation === at;
  function read() {
    if (!current()) return null;
    try {
      if (persistent) return localStorage.getItem(key) ?? memory.get(key);
    } catch {
      /* Use the in-memory copy when storage is disabled. */
    }
    return memory.get(key);
  }
  function write(value: string) {
    if (!current()) return;
    memory.set(key, value);
    try {
      if (persistent) localStorage.setItem(key, value);
    } catch {
      /* Use the in-memory copy when storage is disabled. */
    }
  }
  function clear() {
    if (!current()) return;
    memory.delete(key);
    try {
      if (persistent) localStorage.removeItem(key);
    } catch {
      /* Use the in-memory copy when storage is disabled. */
    }
  }
  return { read, write, clear, current };
}

export function retainedPaths(raw: string, folder: string, count: number): string[] | null {
  try {
    const paths: unknown = JSON.parse(raw);
    if (
      Array.isArray(paths) &&
      paths.length === count &&
      paths.every(
        (p: unknown) =>
          typeof p === 'string' &&
          p.startsWith(folder + '/') &&
          /^[a-f0-9-]+[.][a-z0-9]+$/.test(p.slice(folder.length + 1)),
      )
    )
      return paths as string[];
  } catch {
    /* Invalid drafts cannot supply upload paths. */
  }
  return null;
}
