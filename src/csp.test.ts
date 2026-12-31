import { describe, expect, it } from 'vitest';
import { PHOTON_ORIGIN } from '@/lib/address-suggestions';
import { APP_UPDATE_URL } from '@/lib/app-update';
import { appYoutubeEmbedUrl } from '@/lib/chat/link-preview';
import { TILES_ORIGIN } from '@/lib/map/tiles';
import { VISIT_LOG } from '@/lib/visit-log';
import { COUNT_HOME } from '@/lib/web-analytics';
import SHELL from '../index.html?raw';
import { APP_FRAMES, nativeCsp, TRIAL_API_ORIGIN, webCsp } from '../native-csp';
import NETLIFY from '../netlify.toml?raw';

/**
 * The Content-Security-Policy in netlify.toml lets index.html's inline scripts
 * run by their hashes. Edit a script and its hash changes; in production the
 * script then stops running (the move off thesciclub.netlify.app, or dark mode
 * before first paint) with nothing but a console line to say so. This says it
 * here instead, with the value to paste.
 */

// Each [[headers]] rule, by its path; the policy is the site-wide rule's.
const RULES = new Map(
  NETLIFY.split('[[headers]]')
    .slice(1)
    .map((text) => [/^\s*for = "([^"]+)"$/m.exec(text)?.[1] ?? '', text]),
);
const SITE = RULES.get('/*') ?? '';
const policy = /^\s*Content-Security-Policy = "([^"]+)"$/m.exec(SITE)?.[1] ?? '';

function directive(name: string): string[] {
  const found = policy
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([key]) => key === name);
  return found?.slice(1) ?? [];
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
}

const inline = [...SHELL.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '');

describe('the Content-Security-Policy', () => {
  it('is in netlify.toml', () => {
    expect(policy).not.toBe('');
  });

  it("allows each of index.html's inline scripts by its hash", async () => {
    expect(inline.length).toBeGreaterThan(0);
    const allowed = directive('script-src');
    for (const script of inline) {
      const hash = await sha256(script);
      expect(allowed, `index.html's script starting "${script.trim().slice(0, 40)}"`).toContain(
        hash,
      );
    }
  });

  it('allows no script hash that index.html no longer has', async () => {
    const current = await Promise.all(inline.map(sha256));
    const listed = directive('script-src').filter((source) => source.startsWith("'sha256-"));
    expect(listed.sort()).toEqual(current.sort());
  });

  it('never allows inline script or eval wholesale', () => {
    expect(directive('script-src')).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
  });

  // Inline styles are allowed for Google's button. Their reach is what img-src
  // and font-src allow, so those must stay the club's own, inline data:/blob:
  // (Google's button draws its G logo as a data:image URI, making no network
  // request), and Supabase.
  it('lets an inline style load nothing from anywhere new', () => {
    expect(directive('img-src')).toEqual([
      "'self'",
      'data:',
      'blob:',
      'https://erijdvqnxavwezsbbojv.supabase.co',
      // The organizations' photos, from Able Bodied's own wiki.
      'https://wiki.ablebodied.org',
    ]);
    expect(directive('font-src')).toEqual(["'self'"]);
  });

  it('plays video only from the club and its storage (a GIF, sent as one)', () => {
    expect(directive('media-src')).toEqual(["'self'", 'https://erijdvqnxavwezsbbojv.supabase.co']);
  });

  // The map's tiles come from the Worker the app points at, and nowhere else
  // outside: filling in its address is tiles.ts and this policy together.
  it("reaches the map's tiles Worker and the speed log's", () => {
    expect(directive('connect-src')).toContain(`${TILES_ORIGIN}/`);
    expect(directive('connect-src').filter((s) => s.includes('workers.dev'))).toEqual([
      `${TILES_ORIGIN}/`,
      `${VISIT_LOG}/`,
    ]);
  });

  // Address suggestions ask the origin the code names (2026-10-28).
  it('reaches Photon for address suggestions', () => {
    expect(directive('connect-src')).toContain(PHOTON_ORIGIN);
  });

  // Only to copy a member's Google photo when they choose it (2026-10-22),
  // and to read a shared sheet of people to invite (2026-11-14).
  it("fetches from Google's photo host and no other of Google's", () => {
    const google = directive('connect-src').filter((s) => s.includes('google'));
    expect(google).toEqual([
      'https://lh3.googleusercontent.com',
      'https://accounts.google.com/gsi/',
      'https://docs.google.com/spreadsheets/',
    ]);
  });

  // A video plays from YouTube's privacy-enhanced host; nothing else may be
  // framed inside the club, Instagram included (the owner, 2026-10-06).
  it("frames only YouTube's privacy-enhanced player, Google's sign-in and the visit counter", () => {
    expect(directive('frame-src')).toEqual([
      'https://www.youtube-nocookie.com',
      'https://accounts.google.com/gsi/',
      `${COUNT_HOME}/`,
    ]);
  });

  // One file from Google, not the whole of accounts.google.com. Cloudflare's
  // analytics runs only in the counter's frame (src/lib/web-analytics.ts).
  it("loads Google's sign-in script and no other script from elsewhere", () => {
    expect(directive('script-src').filter((s) => s.startsWith('https:'))).toEqual([
      'https://accounts.google.com/gsi/client',
    ]);
    expect(policy).not.toContain('cloudflareinsights');
  });

  it('still lets no other site frame the club', () => {
    expect(directive('frame-ancestors')).toEqual(["'none'"]);
    expect(SITE).toMatch(/^\s*X-Frame-Options = "DENY"$/m);
  });

  // The YouTube page's edge function (src/embed-youtube.test.ts) is the one
  // exception, for that path alone.
  it('is not loosened for any other page', () => {
    expect([...RULES.keys()]).toContain('/*');
    for (const [path, text] of RULES) {
      if (path === '/*') continue;
      expect(text, path).not.toMatch(/Content-Security-Policy|X-Frame-Options/);
    }
    const edgePaths = [...NETLIFY.matchAll(/^\s*path = "([^"]+)"$/gm)].map((m) => m[1]);
    // The event and question previews answer only what fetches previews, with
    // a page of tags (event-preview.ts, topic-preview.ts).
    expect(edgePaths).toEqual([
      '/embed/youtube.html',
      '/e/*',
      '/events/*',
      '/events',
      '/chat/rooms/*',
    ]);
  });
});

/**
 * The store app's policy (native-csp.ts), written into its index.html: the
 * website's, less what the app does not load and what a <meta> ignores.
 */
describe("the store app's Content-Security-Policy", () => {
  const app = nativeCsp(webCsp(NETLIFY));

  function appDirective(name: string): string[] {
    const found = app
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .find(([key]) => key === name);
    return found?.slice(1) ?? [];
  }

  it('is made from the site-wide policy, whatever rule comes first', () => {
    expect(webCsp(NETLIFY)).toBe(policy);
    const page = `[[headers]]\n  for = "/x"\n  [headers.values]\n    Content-Security-Policy = "default-src 'none'"\n`;
    expect(webCsp(page + NETLIFY)).toBe(policy);
  });

  it("allows index.html's inline scripts by the same hashes, and nothing wholesale", async () => {
    const allowed = appDirective('script-src');
    for (const script of inline) expect(allowed).toContain(await sha256(script));
    expect(allowed).not.toContain("'unsafe-inline'");
    expect(app).not.toContain("'unsafe-eval'");
  });

  it('names the app’s own capacitor://localhost beside every self', () => {
    for (const name of ['default-src', 'script-src', 'connect-src', 'img-src', 'font-src']) {
      expect(appDirective(name)).toEqual(
        expect.arrayContaining(["'self'", 'capacitor://localhost']),
      );
    }
  });

  it('reaches Supabase, the geocoder, address suggestions, Google photos, the map tiles, the speed log, the update file, the App Store lookup and the Google Maps link reader, nothing else of Google', () => {
    expect(appDirective('connect-src')).toEqual([
      "'self'",
      'capacitor://localhost',
      // The map reads a photograph this device keeps (2026-12-26: it showed "1").
      'blob:',
      'https://erijdvqnxavwezsbbojv.supabase.co',
      'wss://erijdvqnxavwezsbbojv.supabase.co',
      'https://nominatim.openstreetmap.org',
      'https://photon.komoot.io',
      'https://lh3.googleusercontent.com',
      `${TILES_ORIGIN}/`,
      `${VISIT_LOG}/`,
      APP_UPDATE_URL,
      'https://itunes.apple.com/lookup',
      'https://thesciclub.com/maps-link',
    ]);
    expect(app).not.toContain('google.com');
    expect(app).not.toContain('cloudflareinsights');
    expect(appDirective('object-src')).toEqual(["'none'"]);
  });

  // YouTube refuses capacitor://localhost, so the app frames the club's
  // player page, which frames YouTube. Nothing else, Google's sign-in included.
  it("frames only the club's YouTube player page", () => {
    expect(appDirective('frame-src')).toEqual(['https://thesciclub.com/embed/']);
    expect(appYoutubeEmbedUrl('dQw4w9WgXcQ').startsWith(APP_FRAMES)).toBe(true);
    expect(app).not.toContain('youtube');
  });

  it('leaves out what a <meta> ignores or the app has not', () => {
    expect(appDirective('frame-ancestors')).toEqual([]);
    expect(appDirective('worker-src')).toEqual([]);
    expect(appDirective('manifest-src')).toEqual([]);
  });

  it('adds only the test analytics gateway to native connect-src when explicitly requested', () => {
    expect(app).not.toContain('tests.thesciclub.com');
    const trial = nativeCsp(webCsp(NETLIFY), TRIAL_API_ORIGIN);
    const trialConnect =
      trial
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .find(([key]) => key === 'connect-src')
        ?.slice(1) ?? [];
    expect(trialConnect).toContain(TRIAL_API_ORIGIN);
    expect(trialConnect.slice(0, -1)).toEqual(appDirective('connect-src'));
  });
});
