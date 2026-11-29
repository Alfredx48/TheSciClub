/** Runs `task` when the page is idle; returns a cancel. */
export function whenIdle(task: () => void): () => void {
  // Safari before 26 has no requestIdleCallback.
  if (typeof (window.requestIdleCallback as unknown) === 'function') {
    const id = window.requestIdleCallback(task, { timeout: 4000 });
    return () => {
      window.cancelIdleCallback(id);
    };
  }
  const id = window.setTimeout(task, 2000);
  return () => {
    window.clearTimeout(id);
  };
}
