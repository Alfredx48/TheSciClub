/** Which events of a calendar the wiki shows, and how. */

/** Words that say an event is for people with disabilities, in the languages of the calendars read. */
const FOR_US =
  /adapt(?!er)|wheel ?chair|\bpara(?!de|chut|graph|dise|llel|mount|keet|noi|bol|son|sit)|disab|handi(?!cap (?:race|start|stakes|golf|index)|craft|work)|hand-?cycl|sled hockey|sledge|\bsit[- ]?ski|mono-?ski|bi-?ski|boccia|goal ?ball|quad rugby|\bblind\b|visually? impair|low vision|\bdeaf|amput|limb (?:loss|diff)|spinal|\bsci\b|inclusi|special olympics|special needs|unified|all[- ]abilit|sensory|autis|down syndrome|accessible|hippotherap|therapeutic|fauteuil|inklus|behinder|rollstuhl|rolstoel|aangepast|beperking|g-?sport|g-?voetbal|niepełnospraw|wózk|carrozzin|disabil|silla de ruedas|discapac|cadeira|deficien|deficiên/iu;
/** What is on a calendar but is nothing to go to. */
const NOT_FOR_VISITORS =
  /\b(?:closed|closure|cancel+ed|postponed|board (?:of \w+ )?meeting|board mtg|committee|council meeting|commission meeting|staff|private|no (?:class|practice|program|lesson|session|school|ski)\w*|out of office|office hours|vacation|deadline|registration (?:opens|closes)|placeholder|reg(?:istration)? opens|meeting of the board|vorstand\w*|réunion comité|comité directeur|test event|b-?day|birthday|wedding|rental|reserved|daylight saving\w*|tax day|ressortleitersitzung|incorporated with|tbd|tba|fermé|geschlossen|gesloten|annulé)\b/iu;
/** Kept off the wiki, as its organizations' programs of this kind are. */
/** A day of the year by itself, or nothing on that day. */
const JUST_A_DAY =
  /^(?:happy |observed |no .*|week \d+ of \d{4}|(?:new year['’]?s(?: day| eve)?|christmas(?: day| eve)?|martin luther king.*|mlk.*|president['’]?s['’]? day|valentine['’]?s day|easter.*|good friday|memorial day|labor day|independence day|juneteenth|thanksgiving.*|veterans day|mother['’]?s day|father['’]?s day|columbus day.*|st\.? patrick['’]?s day|(?:oudejaars|kerst)\w*|\w+ (?:kerstdag|paasdag|pinksterdag)|(?:nieuwjaars|valentijns|konings|bevrijdings|hemelvaarts|moeder|vader)dag|cinco de mayo|goede vrijdag|pasen|vacances.*|jour de l['’]an|la saint-sylvestre|pâques)(?: \(.*\)| observed)?)$/iu;
const HELD_BACK =
  /\bhunt(?:s|ing|ers?)?\b|\bshoot(?:s|ing)?\b|firearm|\bgun\b|\brifle|\btrap (?:&|and) skeet/iu;

const MOST = 12;
const DATES = 6;

/** No pictures in the words, and nobody's email, phone or meeting link. */
const tidy = (words = '') =>
  words
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f/gu, '')
    .replace(/https?:\/\/\S+|\S+@\S+\.\w+|(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s|:,–-]+|[\s|:,–-]+$/g, '');
const cut = (words, most) =>
  words.length > most ? `${words.slice(0, most - 3).trimEnd()}…` : words;
/** A meeting's number or password is for those who signed up. */
const SECRET = /pass ?code|password|meeting id|\bpwd\b/i;

/** A link by itself: some calendars have the page's own HTML around it. */
const addressIn = (link = '') =>
  /^https?:\/\/[^\s"<>]+/.exec(link)?.[0].replace(/(?:&nbsp;|[.,;])+$/, '');

/** What a title is known by, once it was read by somebody: its dates and numbers may change. */
export const titleKey = (title) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, ' ')
    .trim();

/**
 * The events that may be shown, one for each date, the next first. `only` keeps those that say they
 * are for people with disabilities, for places whose calendar is mostly about other things.
 * `checked` keeps those whose title was read before (checked.json), and `onNew` hears of the others.
 */
export function fitting(events, { only = false, from = '', checked, onNew } = {}) {
  const seen = new Set();
  return events
    .toSorted((a, b) => `${a.day} ${a.time ?? ''}`.localeCompare(`${b.day} ${b.time ?? ''}`))
    .flatMap(({ day, end, time, link, zone, ...event }) => {
      const title = cut(tidy(event.title), 120);
      const place = SECRET.test(event.place ?? '')
        ? ''
        : cut(tidy(event.place).replace(/, (?:USA|United States)$/, ''), 90);
      if (title.length < 4 || NOT_FOR_VISITORS.test(title) || HELD_BACK.test(title)) return [];
      if (JUST_A_DAY.test(title) || (end ?? day) < from) return [];
      if (only && !FOR_US.test(`${title} ${place}`)) return [];
      const key = `${title.toLowerCase()} ${time ?? ''} ${day}`;
      if (seen.has(key)) return [];
      seen.add(key);
      const address = addressIn(link);
      const one = {
        title,
        day,
        ...(end && { end }),
        ...(time && { time }),
        ...(place && { place }),
        ...(address && { link: address }),
        ...(zone && { zone }),
      };
      if (checked && !checked.has(titleKey(title))) {
        onNew?.(one);
        return [];
      }
      return one;
    });
}

/** The next events as a page lists them: each title once, with its next dates. */
export function lineUp(events, options) {
  const byTitle = new Map();
  for (const { day, zone, ...event } of fitting(events, options)) {
    const key = `${event.title.toLowerCase()} ${event.time ?? ''}`;
    const known = byTitle.get(key);
    if (!known) byTitle.set(key, { title: event.title, days: [day], ...event });
    else if (known.days.length < DATES) known.days.push(day);
    else known.more = true;
  }
  return [...byTitle.values()].slice(0, MOST);
}
