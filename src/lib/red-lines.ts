import { noteShown } from '@/lib/app-errors';

/**
 * Every error line the app shows, in Admin › Errors (the owner, 2026-12-09:
 * "make sure to log this as well as any other errors, which I have seen in
 * red"). They are the app's role="alert" lines, written in some 170 places, so
 * one watch on the page counts them all rather than a hook in each.
 *
 * Looked at a second after the page changes, at most once a second: a line
 * that is gone by then was not read, and a control that counts its own line
 * with useShownError has already done so with a better name for where.
 */

const WAIT_MS = 1000;

/** What is in the page's error lines now, each once. */
export function redLineTexts(root: ParentNode = document): string[] {
  const texts = new Set<string>();
  for (const line of root.querySelectorAll('[role="alert"]')) {
    const text = line.textContent.replace(/\s+/g, ' ').trim();
    if (text) texts.add(text);
  }
  return [...texts];
}

export function watchRedLines(): () => void {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const look = () => {
    timer = null;
    for (const text of redLineTexts()) noteShown('red line', text);
  };
  const observer = new MutationObserver(() => {
    timer ??= setTimeout(look, WAIT_MS);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    if (timer) clearTimeout(timer);
  };
}
