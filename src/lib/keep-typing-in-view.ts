/**
 * The box being typed in stays in sight above the keyboard, in a sheet or screen held to the
 * screen itself (the owner, 2026-12-04, sharing an event: "the keyboard covers over the text box
 * and I can't see what I'm typing").
 *
 * index.css ends the app's frame, `.sheet-above-keyboard` and `.screen-above-keyboard` at the
 * keyboard once the app knows it is up (keyboard-room.ts, native-shell.ts). What is left is
 * shorter, so the box may now be below what it shows: it is scrolled back into sight, and in a
 * sheet a message box with the Send under it, as the two are used together.
 * `pnpm check:keyboard` tries it in a browser.
 */

import { takesTyping } from '@/lib/takes-typing';

const HELD = '.sheet-above-keyboard, .screen-above-keyboard';

/** Scrolls the focused box, and a message box's Send, into what its sheet shows. */
export function revealTyping(root: HTMLElement = document.documentElement): void {
  const box = document.activeElement;
  if (!takesTyping(box) || !(box instanceof HTMLElement) || !('keyboard' in root.dataset)) return;
  // Leave an already visible sign-in email in place while the keyboard opens.
  if (box.hasAttribute('data-signin-contact') && window.visualViewport) {
    const { top, bottom } = box.getBoundingClientRect();
    const { offsetTop, height } = window.visualViewport;
    if (top >= offsetTop && bottom <= offsetTop + height) return;
  }
  // Any box: the app's frame is shorter too, and a box low in it can be left below what it
  // shows (keyboard-check's `frame`). Send goes with it only in a sheet, where the two fit;
  // on a long form it would push the box back out of sight.
  const send =
    box instanceof HTMLTextAreaElement && box.closest(HELD)
      ? box.closest('form')?.querySelector<HTMLElement>('button[type="submit"]')
      : null;
  send?.scrollIntoView({ block: 'nearest' });
  box.scrollIntoView({ block: 'nearest' });
}

/** Started with the installed app (installed-app.tsx); returns how to stop. */
export function startKeepTypingInView(root: HTMLElement = document.documentElement): () => void {
  let frame = 0;
  const later = () => {
    cancelAnimationFrame(frame);
    // After the sheet has moved: the keyboard's height is set, then drawn.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        revealTyping(root);
      });
    });
  };
  // The keyboard coming up, or growing (a bar of suggestions over it).
  const watch = new MutationObserver(later);
  watch.observe(root, { attributes: true, attributeFilter: ['data-keyboard', 'style'] });
  // From one box to the next, the keyboard stays up and nothing above changes.
  document.addEventListener('focusin', later);
  return () => {
    cancelAnimationFrame(frame);
    watch.disconnect();
    document.removeEventListener('focusin', later);
  };
}
