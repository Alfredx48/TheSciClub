/**
 * Crawlers, and names that are only an opt-out, that gather pages for training AI models. Search
 * engines are left out, and so are the AI search crawlers that link back to the wiki, and all of
 * OpenAI's and Anthropic's, which may send people here. That is why the opt-out for every
 * company, __usage_ai-training, is not on it: those two back it. ablebodied.org's robots.txt
 * has the same list, and cloudflare/wiki-domain/_worker.js refuses the crawlers on it.
 */
export const AI_TRAINING: readonly string[] = [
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
    '# The one form, which every page links to with itself filled in. Each opening runs code.',
    'Disallow: /update?',
    '',
    '# Not for these to train AI models on.',
    ...AI_TRAINING.map((name) => `User-agent: ${name}`),
    'Disallow: /',
    '',
    `Sitemap: ${site}/sitemap.xml`,
    '',
  ].join('\n');
