/**
 * Reads kept in memory and shared between screens (the organizations
 * directory, the tag taxonomy, the calendar feeds) register how to forget
 * themselves here, and are forgotten together: at sign-out, so the next
 * person on the phone reads their own, and between tests.
 *
 * Its own module, importing nothing, so the test setup can reach it without
 * loading the Supabase client ahead of a test file's mock of it.
 */
const forgetters = new Set<() => void>();
let keepingOwnRow = false;

export function onForgetSharedReads(forget: () => void): void {
  forgetters.add(forget);
}

/** True while `forgetSharedReads({ keepOwnRow: true })` is clearing club caches on pause. */
export function isKeepingOwnRow(): boolean {
  return keepingOwnRow;
}

export function forgetSharedReads(options: { keepOwnRow?: boolean } = {}): void {
  const prev = keepingOwnRow;
  keepingOwnRow = Boolean(options.keepOwnRow);
  try {
    for (const forget of forgetters) forget();
  } finally {
    keepingOwnRow = prev;
  }
}

const changeListeners = new Set<() => void>();

/** For a read that holds events or organizations, to let go when they change. */
export function onCalendarChanged(listener: () => void): void {
  changeListeners.add(listener);
}

/**
 * This device added, changed or removed an event or an organization. What is
 * kept is let go, so the Events tab reads it all again when it is next shown
 * (it stays mounted, and re-reads then): the list, who is near, the map and
 * the directory (the owner, 2026-11-01).
 */
export function calendarChanged(): void {
  for (const listener of changeListeners) listener();
}

const rsvpListeners = new Set<() => void>();

/** For a read that holds the viewer's RSVPs or event going counts, to let go when an RSVP changes. */
export function onRsvpChanged(listener: () => void): void {
  rsvpListeners.add(listener);
}

/** This device saved or cleared an RSVP. */
export function rsvpChanged(): void {
  for (const listener of rsvpListeners) listener();
}

const directoryListeners = new Set<() => void>();

/** For a read of the directory, to let go when who is in it may have changed. */
export function onDirectoryChanged(listener: () => void): void {
  directoryListeners.add(listener);
}

/** This device blocked or unblocked someone, or changed its own profile. */
export function directoryChanged(): void {
  for (const listener of directoryListeners) listener();
}

const photoListeners = new Set<() => void>();
/** At most one re-read per this long, however many faces fail at once. */
export const PHOTO_RECHECK_MS = 30_000;
let lastPhotoRecheck: number | null = null;
// One re-read at the end of a window a face broke in, so none is lost.
let trailingRecheck: ReturnType<typeof setTimeout> | null = null;

/** For a kept read that names photographs, to read again behind what it shows. */
export function onPhotoBroke(listener: () => void): void {
  photoListeners.add(listener);
}

function recheckPhotos(now: number): void {
  if (trailingRecheck !== null) clearTimeout(trailingRecheck);
  trailingRecheck = null;
  lastPhotoRecheck = now;
  for (const listener of photoListeners) listener();
}

/**
 * A photograph would not load or sign: likely changed elsewhere, its old file
 * gone. Kept reads are read again behind what they show, once per
 * PHOTO_RECHECK_MS; a break inside the window is read once at its end.
 */
export function photoBroke(now = Date.now()): void {
  if (lastPhotoRecheck === null || now - lastPhotoRecheck >= PHOTO_RECHECK_MS) {
    recheckPhotos(now);
    return;
  }
  if (trailingRecheck !== null) return;
  trailingRecheck = setTimeout(
    () => {
      recheckPhotos(Date.now());
    },
    lastPhotoRecheck + PHOTO_RECHECK_MS - now,
  );
}

const faceListeners = new Set<() => void>();
/** A page shown again looks for changed photos at most this often. No timer. */
export const FACES_FRESH_MS = 30 * 60_000;
let faceHolders = 0;
let lastFacesLook: number | null = null;

/** For a kept read that names photographs, told when the page is shown again. */
export function onFacesStale(listener: () => void): void {
  faceListeners.add(listener);
}

function onFacesShown(): void {
  if (document.visibilityState !== 'visible') return;
  const now = Date.now();
  if (lastFacesLook !== null && now - lastFacesLook < FACES_FRESH_MS) return;
  lastFacesLook = now;
  for (const listener of faceListeners) listener();
}

/**
 * Held by each screen drawing faces: while any does, a page hidden and shown
 * again tells the kept reads, once per FACES_FRESH_MS. Nothing while it stays seen.
 */
export function holdFacesFresh(): () => void {
  faceHolders += 1;
  if (faceHolders === 1) {
    // Just read: a page shown again within the minute asks nothing.
    lastFacesLook ??= Date.now();
    document.addEventListener('visibilitychange', onFacesShown);
  }
  return () => {
    faceHolders -= 1;
    if (faceHolders > 0) return;
    document.removeEventListener('visibilitychange', onFacesShown);
  };
}

onForgetSharedReads(() => {
  lastPhotoRecheck = null;
  if (trailingRecheck !== null) clearTimeout(trailingRecheck);
  trailingRecheck = null;
  lastFacesLook = null;
});

// A check-in or a claimed registration may also join the host organization.
const membershipListeners = new Set<() => void>();
export function onMembershipChanged(listener: () => void): void {
  membershipListeners.add(listener);
}
export function membershipChanged(): void {
  for (const listener of membershipListeners) listener();
}
