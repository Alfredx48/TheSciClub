import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The owner, 2026-12-04: when the app failed it left a blank screen. public/failure.js shows a
 * screen in its place, and in the store apps it says to update the app or use the website.
 */
const FAILURE = '../public/failure.js';

async function load(userAgent: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  document.body.innerHTML = '<div id="root"></div>';
  vi.resetModules();
  await import(/* @vite-ignore */ FAILURE);
}

function failScript() {
  const script = document.createElement('script');
  script.src = `${window.location.origin}/assets/index-Ab1.js`;
  document.body.appendChild(script);
  script.dispatchEvent(new Event('error'));
}

afterEach(() => {
  vi.restoreAllMocks();
  document.getElementById('club-failed')?.remove();
  delete window.__clubFailed;
  delete window.__clubStarted;
});

describe('the failure screen', () => {
  it('replaces a blank page in the iPhone app, with the App Store and the website', async () => {
    await load('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) TheSciClub/1.0');
    failScript();

    const screen = document.getElementById('club-failed');
    expect(screen?.textContent).toContain('Something went wrong');
    expect(document.getElementById('root')?.style.display).toBe('none');
    const links = [...(screen?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'itms-apps://apps.apple.com/app/id6825594961',
      'https://www.thesciclub.com',
    ]);
  });

  it('after the app has started, shows only when a screen fails to draw', async () => {
    await load('Mozilla/5.0 (Linux; Android 15) TheSciClub/1.0');
    window.__clubStarted?.();
    failScript();
    expect(document.getElementById('club-failed')).toBeNull();

    window.__clubFailed?.();
    const links = [...document.querySelectorAll('#club-failed a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links[0]).toBe('https://play.google.com/store/apps/details?id=com.thesciclub.app');
  });
});
