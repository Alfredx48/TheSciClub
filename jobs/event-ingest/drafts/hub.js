/**
 * Adaptive Rec Hub for the event drafts: its own copy of ../scrapers/adaptiverechub-events.js,
 * apart from it so a change here never touches today's import.
 *
 * Different from that one: the date comes from the event's own page. For a repeating event the
 * list gives a later date than the page does (4 of 7 read on 2026-12-29, and the page agreed with
 * the organizer's calendar). `raw` is what the hub itself says, for the agent: the event's card on
 * the list and its whole page, not what was read of them.
 *
 * `load(url, init)` answers with a page's text, so a run can use saved samples and a night's
 * pages are asked for once.
 */

import * as cheerio from 'cheerio';
import { convertRichText } from '../scrapers/rich-text.js';
import { zonedPartsToUtc } from '../scrapers/timezone.js';
import { pageWords } from './borp-pages.js';

const ORIGIN = 'https://adaptiverechub.org';
export const HUB_LIST = `${ORIGIN}/wp-json/kbf/v2/events`;
const ZONE = 'America/Los_Angeles';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The list request: every event within 100 miles of San Jose, as today's import asks. */
export const HUB_LIST_REQUEST = {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: 'offset=0&limit=500&latitude=37.389338&longitude=-121.887614&radius=100&sort=closest',
};

function pacific(year, month, day, hour, minute, half) {
  const parts = { year, month, day, hour: (hour % 12) + (/p/i.test(half) ? 12 : 0), minute };
  return zonedPartsToUtc({ ...parts, second: 0 }, ZONE).toISOString();
}

/** "02/27/27 11:30 AM" */
export function listDate(text) {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{2})\s+(\d{1,2}):(\d{2})\s*([AP]M)/i.exec(text ?? '');
  return m ? pacific(2000 + +m[3], +m[1], +m[2], +m[4], +m[5], m[6]) : null;
}

/** "Sunday, Jan 10th, 2027 11:30am" */
export function pageDate(text) {
  const m =
    /([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})\s+(\d{1,2}):(\d{2})\s*([ap]m)/i.exec(
      text ?? '',
    );
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  return month ? pacific(+m[3], month, +m[2], +m[4], +m[5], m[6]) : null;
}

/** The list answer's cards. Throws when there are none: the markup changed. */
export function hubCards(answer) {
  const content = JSON.parse(answer)?.data?.content;
  if (typeof content !== 'string') throw new Error('The hub’s list is not laid out as it was.');
  const $ = cheerio.load(content);
  const cards = $('div.event-card.card-item')
    .toArray()
    .map((el) => {
      const card = $(el);
      const said = card.find('.date span').text().trim();
      return {
        url: card.find('.title a').attr('href')?.trim(),
        title: card.find('.title a').text().trim(),
        start_time: listDate(said),
        card: pageWords($.html(card)),
        location: card.find('.location span').text().trim(),
        host_name:
          (card.find('.program p a').text() || card.find('.program p').text()).trim() || null,
      };
    })
    .filter((card) => card.url && card.title && card.start_time);
  if (cards.length === 0) throw new Error('The hub’s list has no event that can be read.');
  return cards;
}

/** An event page's description, sign-up link and dates. */
export function hubPage(html, url) {
  const $ = cheerio.load(html);
  $('.__cf_email__').each((_, el) => {
    $(el).replaceWith($(el).text() || '[email protected]');
  });
  const words = convertRichText($('.video-hero__description').html() ?? '', url);
  const dates = $('h6')
    .filter((_, el) => /^dates\s*&\s*times$/i.test($(el).text().trim()))
    .first()
    .next('ul')
    .find('li')
    .toArray()
    .map((el) => $(el).text().trim());
  let link = null;
  try {
    const target = new URL($('a.kbf_primary_btn[href]').first().attr('href') ?? '', url);
    // One that stays on the hub is its own navigation, not a sign-up.
    if (target.hostname !== new URL(ORIGIN).hostname) link = target.href;
  } catch {
    link = null;
  }
  return {
    description: words.text,
    description_html: words.html,
    registration_url: link,
    dates,
  };
}

/** The list's own words: every event on it, whether or not it could be read. */
export const hubListWords = (answer) => pageWords(JSON.parse(answer)?.data?.content ?? '');

/** An event page's own words, without the other events the hub puts under it. */
const eventWords = (html) => pageWords(html).split(/\nOur Other Events\n/)[0];

/** Every card but those `skip` says to leave, each read with its own page. */
export async function hubEvents(load, { skip = () => false } = {}) {
  const cards = hubCards(await load(HUB_LIST, HUB_LIST_REQUEST)).filter((card) => !skip(card));
  const out = [];
  for (const { card: listed, ...card } of cards) {
    const html = await load(card.url);
    const { dates, ...page } = hubPage(html, card.url);
    const starts = dates.map(pageDate).filter(Boolean).sort();
    out.push({
      external_id: card.url,
      ...card,
      ...page,
      start_time: starts[0] ?? card.start_time,
      end_time: null,
      all_day: false,
      timezone: card.location ? ZONE : null,
      status: 'on',
      raw: {
        source_page: { from: card.url, text: eventWords(html) },
        card_on_the_list: listed,
        sign_up_button: page.registration_url,
      },
    });
  }
  return out;
}
