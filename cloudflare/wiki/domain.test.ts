// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_TRAINING } from '../../wiki/robots';
// @ts-expect-error plain JavaScript: it is uploaded as it is, with no build.
import domain from '../wiki-domain/_worker.js';

const worker = domain as { fetch(request: Request): Promise<Response> };

// The wiki turns away crawlers that train AI models, and must never turn away search engines or
// the previews of shared links with them.
describe("the wiki's address", () => {
  afterEach(() => vi.unstubAllGlobals());

  const statusFor = async (agent: string, path = '/') => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('a page')));
    const request = new Request(`https://wiki.ablebodied.org${path}`, {
      headers: { 'User-Agent': `Mozilla/5.0 (compatible; ${agent}/1.0; +https://example.com)` },
    });
    return (await worker.fetch(request)).status;
  };

  it('refuses every AI training crawler that robots.txt names, and no search engine', async () => {
    // Names that are only read in robots.txt: no crawler calls itself by them.
    const optOuts = ['Google-Extended', 'Applebot-Extended'];
    for (const agent of AI_TRAINING.filter((name) => !optOuts.includes(name))) {
      expect([agent, await statusFor(agent)]).toEqual([agent, 403]);
      expect([agent, await statusFor(agent, '/robots.txt')]).toEqual([agent, 200]);
    }
    for (const agent of [
      'Googlebot',
      'bingbot',
      'DuckDuckBot',
      'Applebot',
      'GPTBot',
      'OAI-SearchBot',
      'ChatGPT-User',
      'ClaudeBot',
      'Claude-SearchBot',
      'PerplexityBot',
      'facebookexternalhit',
      'Safari',
    ]) {
      expect([agent, await statusFor(agent)]).toEqual([agent, 200]);
    }
  });
});
