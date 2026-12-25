// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cloudflareHeaders, cloudflareRedirects } from './cloudflare-site-rules.mjs';

const toml = readFileSync('netlify.toml', 'utf8');

// Cloudflare serves what these files say: a header lost here is lost on the site.
describe('the Cloudflare headers', () => {
  it("carry the site's security headers, naming the test project only on the test site", () => {
    const live = cloudflareHeaders(toml);
    const site = live.split(/^(?=\/)/m).find((rule) => rule.startsWith('/*\n')) ?? '';
    expect(site).toMatch(
      /^ {2}Content-Security-Policy: default-src 'self';.*frame-ancestors 'none'/m,
    );
    expect(site).toMatch(/^ {2}X-Frame-Options: DENY$/m);
    expect(live).toContain('erijdvqnxavwezsbbojv');

    const tests = cloudflareHeaders(toml, 'scwgwzyuzlrsvwzcavqb');
    expect(tests).not.toContain('erijdvqnxavwezsbbojv');
    expect(tests).toContain('https://sciclub-speed-tests.');
    expect(tests).not.toContain('https://sciclub-speed.');
    expect(tests).toContain('wss://scwgwzyuzlrsvwzcavqb.supabase.co');
    expect(() => cloudflareHeaders(toml, 'erijdvqnxavwezsbbojv')).toThrow();

    // The single-page catch-all is wrangler.toml's job; a 200 rule here would loop.
    expect(cloudflareRedirects(toml)).not.toContain('index.html');
  });

  // 2026-12-05: Cloudflare answers a path not in run_worker_first with the app's page before the
  // Worker runs, so its 404 for a missing script (cloudflare/worker.ts, missingFile) never ran.
  it("send the app's scripts and styles through the Worker", () => {
    const wrangler = readFileSync('cloudflare/wrangler.toml', 'utf8');
    expect(wrangler).toContain('"/near"');
    expect(wrangler).toContain('"/assets/*.js"');
    expect(wrangler).toContain('"/assets/*.css"');
    // The release's files in one (release-pack.ts).
    expect(wrangler).toContain('"/assets/*.txt"');
  });

  // An installed app only updates if these are asked for afresh every time:
  // Cloudflare's default kept them four hours (the owner, 2026-11-21).
  it('ask again every time for the service worker and the release it names', () => {
    const rules = cloudflareHeaders(toml).split(/^(?=\/)/m);
    for (const path of ['/sw.js', '/version.json']) {
      expect(rules.find((rule) => rule.startsWith(`${path}\n`))).toMatch(
        /^ {2}Cache-Control: no-cache$/m,
      );
    }
  });
});
