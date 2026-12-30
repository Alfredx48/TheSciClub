/**
 * For a minute or two after a release, Cloudflare still answers some requests with the page of the
 * version before, whose scripts are gone: a new page then shows nothing at all. This file keeps its
 * name from release to release, so it is always there. When a script of the page is gone it asks for
 * the page until the scripts it names are there too, and loads it again: once, so that a page that
 * is broken for another reason never goes round in circles.
 */
(() => {
  /** The same note main.tsx leaves when a part it loads later is gone. */
  const RELOADED = 'wiki-reloaded';
  const TEN_MINUTES = 600_000;
  /** Seconds before each look. */
  const WAITS = [2, 3, 5, 5, 10, 10, 15, 20, 30, 30, 60];
  let looking = false;

  /** Whether the page, asked for now, names scripts that are there. */
  async function isThere() {
    try {
      const page = await fetch(location.href, { cache: 'reload' });
      const [, script] = / src="(\/assets\/[^"]+\.js)"/.exec(await page.text()) ?? [];
      if (!script) return false;
      const answer = await fetch(script, { method: 'HEAD', cache: 'reload' });
      return answer.ok && /javascript/.test(answer.headers.get('Content-Type') ?? '');
    } catch {
      return false;
    }
  }

  async function look() {
    let before = false;
    for (const seconds of WAITS) {
      await new Promise((done) => setTimeout(done, seconds * 1000));
      const now = await isThere();
      // Twice in a row, as old and new answers come mixed for a while.
      if (now && before) {
        sessionStorage.setItem(RELOADED, String(Date.now()));
        location.reload();
        return;
      }
      before = now;
    }
  }

  addEventListener(
    'error',
    ({ target }) => {
      if (looking || !(target instanceof HTMLScriptElement)) return;
      if (!target.src.startsWith(`${location.origin}/assets/`)) return;
      looking = true;
      try {
        if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < TEN_MINUTES) return;
      } catch {
        // No way to know that it has been loaded again already.
        return;
      }
      void look();
    },
    true,
  );
})();
