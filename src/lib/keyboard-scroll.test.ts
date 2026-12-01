import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyboardScroll, LINE_PX } from '@/lib/keyboard-scroll';

function scroller(height: number) {
  const box = document.createElement('div');
  box.style.overflowY = 'auto';
  Object.defineProperty(box, 'clientHeight', { value: height });
  Object.defineProperty(box, 'clientWidth', { value: 400 });
  Object.defineProperty(box, 'scrollHeight', { value: height * 5 });
  box.getClientRects = () => [{}] as unknown as DOMRectList;
  const scrollBy = vi.fn();
  const scrollTo = vi.fn();
  box.scrollBy = scrollBy;
  box.scrollTo = scrollTo;
  return { box, scrollBy, scrollTo };
}

function press(key: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, cancelable: true });
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('keyboardScroll', () => {
  // The owner, 2026-12-01: with focus on <main> after a route change, the
  // keys moved nothing, since the screen scrolls a box inside it.
  it('moves the screen’s largest box from <main>, and leaves typing alone', () => {
    const main = document.createElement('main');
    main.tabIndex = -1;
    const small = scroller(100);
    const screen = scroller(600);
    const field = document.createElement('input');
    main.append(small.box, screen.box, field);
    document.body.append(main);

    main.focus();
    const down = press('PageDown');
    expect(keyboardScroll(down, null)).toBe(screen.box);
    expect(down.defaultPrevented).toBe(true);
    expect(screen.scrollBy).toHaveBeenCalledWith(expect.objectContaining({ top: 525 }));
    expect(small.scrollBy).not.toHaveBeenCalled();

    keyboardScroll(press('End'), null);
    expect(screen.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 3000 }));

    // The box last clicked in wins over the largest.
    keyboardScroll(press('ArrowDown'), small.box);
    expect(small.scrollBy).toHaveBeenCalledWith(expect.objectContaining({ top: LINE_PX }));

    // A held arrow's repeats are left to the glide (2026-12-01: they were choppy).
    small.scrollBy.mockClear();
    const held = new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: true, cancelable: true });
    expect(keyboardScroll(held, small.box)).toBe(small.box);
    expect(held.defaultPrevented).toBe(true);
    expect(small.scrollBy).not.toHaveBeenCalled();

    field.focus();
    const typed = press('Home');
    expect(keyboardScroll(typed, null)).toBeNull();
    expect(typed.defaultPrevented).toBe(false);
  });
});
