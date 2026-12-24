/**
 * Crawlers, and names that are only an opt-out, that gather pages for training AI models. Search
 * engines are left out, and so are the AI search crawlers that link back to the wiki
 * (OAI-SearchBot, Claude-SearchBot, PerplexityBot). ablebodied.org's robots.txt has the same
 * list, and cloudflare/wiki-domain/_worker.js refuses the crawlers on it.
 */
export const AI_TRAINING: readonly string[] = [
  // Not a crawler: one opt-out for every company that honors it.
  '__usage_ai-training',
  'GPTBot',
  'ClaudeBot',
  'anthropic-ai',
  'Google-Extended',
  'Applebot-Extended',
  'meta-externalagent',
  'FacebookBot',
  'Amazonbot',
  'CCBot',
  'Bytespider',
  'TikTokSpider',
  'DoubaoBot',
  'DeepSeekBot',
  'ChatGLM-Spider',
  'ERNIEBot',
  'Hunyuan',
  'KimiBot',
  'MoonshotBot',
  'PanguBot',
  'QwenBot',
  'YiBot',
  'AI2Bot',
  'Ai2Bot-Dolma',
  'cohere-training-data-crawler',
  'Diffbot',
  'GrokBot',
  'xAI-Grok',
  'ICC-Crawler',
  'img2dataset',
  'LAIONDownloader',
  'MistralAI-Training',
  'omgili',
  'SBIntuitionsBot',
  'Timpibot',
  'webzio-extended',
];

export const robotsTxt = (site: string): string =>
  [
    'User-agent: *',
    'Allow: /',
    '',
    '# Not for training AI models.',
    ...AI_TRAINING.map((name) => `User-agent: ${name}`),
    'Disallow: /',
    '',
    `Sitemap: ${site}/sitemap.xml`,
    '',
  ].join('\n');
