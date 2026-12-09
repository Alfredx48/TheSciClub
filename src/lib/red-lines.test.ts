import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetAppErrors, startAppErrors } from '@/lib/app-errors';
import { redLineTexts, watchRedLines } from '@/lib/red-lines';

afterEach(() => {
  resetAppErrors();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

// The owner, 2026-12-09: "Can we make sure to log this as well as any other
// errors, which I have seen in red".
describe('every red error line is counted for Admin › Errors', () => {
  it('reads the page’s error lines, each once', () => {
    document.body.innerHTML = `
      <p role="alert">Could not load the posts.  Try again.</p>
      <p role="alert"></p>
      <div><span role="alert">Could not load the posts. Try again.</span></div>
      <p>Not an error</p>`;
    expect(redLineTexts()).toEqual(['Could not load the posts. Try again.']);
  });

  it('counts a line that appears, a second later', async () => {
    vi.useFakeTimers();
    const sent = vi.fn((_errors: unknown[]) => Promise.resolve());
    startAppErrors(sent);
    const stop = watchRedLines();
    const line = document.createElement('p');
    line.setAttribute('role', 'alert');
    line.textContent = 'Your reply was not posted. Something went wrong. Try again in a minute.';
    document.body.append(line);
    await Promise.resolve(); // the observer's turn
    vi.advanceTimersByTime(1000 + 3000);
    stop();
    expect(sent.mock.calls[0]?.[0]).toMatchObject([
      {
        kind: 'shown',
        source: 'red line',
        message: 'Your reply was not posted. Something went wrong. Try again in a minute.',
      },
    ]);
  });
});
