/**
 * Multi-day camps from many organizations, most of which have no calendar to read. The list is
 * kept by hand in ../camps.json, each from its organizer's own page, and the public wiki shows
 * the same list. A camp taken off it, or marked `notInClub`, leaves the club's calendar too.
 */

import { readFile } from 'node:fs/promises';
import { allDayInstants } from './day-ranges.js';

const asHtml = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function campEvents(camps) {
  return camps
    .filter(({ notInClub }) => !notInClub)
    .map((camp) => {
      const lines = [
        camp.about,
        camp.only,
        camp.who && `Who it is for: ${camp.who.join('. ')}.`,
        `Sign-up: ${camp.apply.charAt(0).toLowerCase()}${camp.apply.slice(1)}.`,
        camp.cost && `Cost: ${camp.cost}.`,
        camp.help && `Help with the cost: ${camp.help}${/[.!]$/.test(camp.help) ? '' : '.'}`,
        camp.plan && `The plan: ${camp.plan.join('. ')}.`,
      ].filter(Boolean);
      return {
        external_id: `camp:${camp.id}`,
        title: camp.name,
        description: lines.join('\n\n'),
        description_html: lines.map((line) => `<p>${asHtml(line)}</p>`).join(''),
        location: camp.place,
        ...allDayInstants({ first: camp.from, last: camp.to }, camp.timezone),
        all_day: true,
        timezone: camp.timezone,
        url: camp.page ?? camp.link,
        // Only where people can sign up now: the card's button says Register.
        registration_url: camp.open ? camp.link : null,
        // By its name in the club, where that is not the wiki's.
        host_name: camp.nameInClub ?? camp.host,
        tags: [
          'camp',
          'adaptive-sport',
          ...(camp.sports.includes('snow') ? ['winter-sports'] : []),
        ],
      };
    });
}

export class CampsScraper {
  /** The list has every date, so one it no longer gives is removed. */
  complete = true;

  async scrape() {
    const file = await readFile(new URL('../camps.json', import.meta.url), 'utf8');
    return campEvents(JSON.parse(file).camps);
  }
}
