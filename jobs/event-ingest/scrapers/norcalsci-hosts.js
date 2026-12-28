/**
 * Who hosts an event on NorCal SCI's calendar (the owner, 2026-12-28). Two
 * other groups' meetings are on it, and the calendar has no field for that,
 * only the event's words:
 *
 *   - one that names Sonoma is the Sonoma-Marin group's, with The Lionheart
 *     Community beside it;
 *   - one that Lionheart says it hosts is Lionheart's alone;
 *   - every other one is NorCal SCI's: no answer here, so the feed's own
 *     organization stands.
 *
 * Read in the title and the description together: the Sonoma-Marin group and
 * Lionheart's weekly Zoom are named only in their titles. In the calendar's 923
 * events since June 2023, Sonoma was only ever the group's name, never a place.
 */

const LIONHEART = 'The Lionheart Community';
const SONOMA_MARIN = 'Sonoma-Marin SCI Support Group';

/** Written "Lionheart", "LionHeart" and "Lion Heart", Community or Foundation. */
const NAME = String.raw`\blion\s?heart(?:\s+(?:community|foundation))?`;

const LIONHEART_HOSTS = [
  // "… Hospital and The Lionheart Community hosts a meetup", "are hosting", "holds"
  new RegExp(
    String.raw`${NAME}\s+(?:(?:is|are|will be)\s+)?(?:co-?)?(?:host(?:s|ing)?|holds)\b`,
    'i',
  ),
  new RegExp(String.raw`\bhosted\s+by\s+(?:the\s+)?${NAME}`, 'i'),
];

/** "The Lionheart Community’s Weekly Wednesdays" */
const LIONHEART_TITLE = new RegExp(String.raw`^\s*(?:the\s+)?${NAME}['’]s\b`, 'i');

export function hostsOf({ title, description }) {
  const words = `${title ?? ''}\n${description ?? ''}`;
  if (/\bsonoma\b/i.test(words)) return { host_name: SONOMA_MARIN, cohost_names: [LIONHEART] };
  if (LIONHEART_TITLE.test(title ?? '') || LIONHEART_HOSTS.some((said) => said.test(words)))
    return { host_name: LIONHEART };
  return {};
}
