/**
 * BORP's program pages, for what its calendar file does not say: what each program is. These
 * pages allow robots; the sign-up site does not and is never opened.
 */

import * as cheerio from 'cheerio';

const PROGRAMS = 'https://www.borp.org/programs';
/** BORP's category in its calendar file, or a program's name, to its page. First match wins. */
const PAGES = [
  [/youth.*wheelchair basketball/i, `${PROGRAMS}/youth-sports/youth-wheelchair-basketball/`],
  [/^wcbb$/, `${PROGRAMS}/adult-sports/adult-wheelchair-basketball/`],
  [/^powersoccer$/, `${PROGRAMS}/power-soccer/`],
  [/^goalball$/, `${PROGRAMS}/goalball/`],
  [/^cycling$/, `${PROGRAMS}/cycling/`],
  [/^rugby$/, `${PROGRAMS}/adult-sports/rugby/`],
  [/^virtual$/, `${PROGRAMS}/fitness/virtual-fitness/`],
  [/^fitness$/, `${PROGRAMS}/fitness/in-person-fitness/`],
];

/** The page about an event's program, or null: tournaments and one-off events have none. */
export function borpPageFor(event) {
  const [title, category] = event.raw?.program ?? [];
  if (!category || category === 'events') return null;
  return PAGES.find(([about]) => about.test(category) || about.test(title))?.[1] ?? null;
}

/** A page's own words, a line for each block, without its menus, header and footer. */
export function pageWords(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, header, footer, nav, form, [role="navigation"]').remove();
  $('[data-elementor-type="header"], [data-elementor-type="footer"]').remove();
  const main = $('main, [data-elementor-type="wp-page"], #content').first();
  const root = main.length > 0 ? main : $('body');
  root.find('br, p, li, h1, h2, h3, h4, h5, h6, tr, div').after('\n');
  const lines = root
    .text()
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return lines.filter((line, i) => line !== lines[i - 1]).join('\n');
}
