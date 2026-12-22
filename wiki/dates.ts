/** Days as YYYY-MM-DD, compared as words, so no time zone can move one. */

/** Today where the reader is. */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const at = (day: string) => new Date(`${day}T12:00:00Z`);
const words = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options });

export const dayWords = (day: string): string =>
  words({ month: 'long', day: 'numeric', year: 'numeric' }).format(at(day));

/**
 * "February 25 – 28, 2027". Browsers differ in how thin the spaces around the dash are, and the
 * page must come out as it was written at build time.
 */
export const rangeWords = (from: string, to: string): string =>
  words({ month: 'long', day: 'numeric', year: 'numeric' })
    .formatRange(at(from), at(to))
    .replace(/\s/g, ' ');

export const monthAndYear = (day: string): string =>
  words({ month: 'long', year: 'numeric' }).format(at(day));

export const monthOf = (day: string): string => words({ month: 'short' }).format(at(day));
export const dayOf = (day: string): string => words({ day: 'numeric' }).format(at(day));

export interface Window {
  opens: string;
  closes: string;
}

/** The window that is open now, or else the next one to open. */
export function nextWindow(
  windows: readonly Window[],
  day: string,
): (Window & { open: boolean }) | null {
  const [next] = windows
    .filter(({ closes }) => closes >= day)
    .toSorted((a, b) => a.opens.localeCompare(b.opens));
  return next ? { ...next, open: next.opens <= day } : null;
}
