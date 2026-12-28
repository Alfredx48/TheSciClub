/**
 * Reads calendars organizations publish on their own websites, as days and times of day where the
 * event is: "2027-01-05" and "18:00". Nobody's time zone moves them after that.
 *
 * Every reader gives a list of { title, day, time?, end?, place?, link?, zone? }, one for each date
 * from `from` to `to`. `zone` is the time zone of `time`, where the calendar says. What cannot be
 * read for certain is left out.
 */

const DAY = 86_400_000;
const NAMES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

const ms = (day) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
export const addDays = (day, count) => dayOf(ms(day) + count * DAY);
const weekday = (day) => new Date(ms(day)).getUTCDay();

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  eacute: 'é',
  egrave: 'è',
};

/** Words without markup, on one line. */
export const plain = (text) =>
  String(text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) =>
      String.fromCodePoint(Number.parseInt(code, hex ? 16 : 10)),
    )
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all)
    .replace(/\s+/g, ' ')
    .trim();

/** The day and time on the wall in `zone` at a moment. */
export function wallTime(at, zone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(at))
      .map(({ type, value }) => [type, value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** A zone's name where it is that of a place: UTC says nothing about the time there. */
export const placeZone = (name) => {
  if (!name?.includes('/') || name.startsWith('Etc/')) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

/** Lines of an .ics file, with the folded ones joined, as { name, params, value }. */
function linesOf(text) {
  return text
    .replace(/\r?\n[ \t]/g, '')
    .split(/\r?\n/)
    .flatMap((line) => {
      const found = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^;:]*))*):(.*)$/.exec(line);
      if (!found) return [];
      const params = Object.fromEntries(
        [...found[2].matchAll(/;([\w-]+)=("[^"]*"|[^;:]*)/g)].map(([, name, value]) => [
          name.toUpperCase(),
          value.replaceAll('"', ''),
        ]),
      );
      return [{ name: found[1].toUpperCase(), params, value: found[3] }];
    });
}

const unescaped = (text) => plain(text.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1'));

/** A date of an .ics file. One in UTC is moved to the calendar's own zone, and is lost without it. */
function dateOf({ value }, zone) {
  const found = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z)?)?$/.exec(value.trim());
  if (!found) return null;
  const [, year, month, date, hour, minute, utc] = found;
  const day = `${year}-${month}-${date}`;
  if (!hour) return { day };
  if (!utc) return { day, time: `${hour}:${minute}` };
  return zone ? wallTime(`${day}T${hour}:${minute}:00Z`, zone) : null;
}

/** The days a rule repeats on, up to `to`, or null where the rule is of a kind not read here. */
export function repeats(first, rule, to, zone) {
  const parts = Object.fromEntries(rule.split(';').map((part) => part.split('=')));
  const {
    FREQ,
    INTERVAL = '1',
    COUNT,
    UNTIL,
    BYDAY,
    BYMONTHDAY,
    BYMONTH,
    WKST = 'MO',
    ...others
  } = parts;
  if (Object.keys(others).some(Boolean)) return null;
  const step = Number(INTERVAL);
  const until = UNTIL ? dateOf({ value: UNTIL }, zone ?? 'UTC')?.day : undefined;
  if (!(step >= 1) || (UNTIL && !until)) return null;
  const last = until && until < to ? until : to;
  const byDay = BYDAY?.split(',').map((one) => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(one));
  if (byDay?.some((one) => !one)) return null;
  const wanted = byDay?.map(([, nth, name]) => ({
    nth: Number(nth ?? 0),
    on: NAMES.indexOf(name),
  }));

  /** The days of one turn of the rule, in order. */
  let turn;
  if (FREQ === 'DAILY') {
    if (BYMONTHDAY || BYMONTH || wanted?.some(({ nth }) => nth)) return null;
    turn = (n) => {
      const day = addDays(first, n * step);
      return !wanted || wanted.some(({ on }) => on === weekday(day)) ? [day] : [];
    };
  } else if (FREQ === 'WEEKLY') {
    if (BYMONTHDAY || BYMONTH || wanted?.some(({ nth }) => nth)) return null;
    const starts = NAMES.indexOf(WKST);
    const monday = addDays(first, -((weekday(first) - starts + 7) % 7));
    const days = (wanted ?? [{ on: weekday(first) }]).map(({ on }) => (on - starts + 7) % 7);
    turn = (n) => days.toSorted((a, b) => a - b).map((on) => addDays(monday, n * step * 7 + on));
  } else if (FREQ === 'MONTHLY' || FREQ === 'YEARLY') {
    if (FREQ === 'YEARLY' && (BYDAY || BYMONTHDAY) && !BYMONTH) return null;
    if (BYMONTH && (FREQ === 'MONTHLY' || !/^\d+$/.test(BYMONTH))) return null;
    if (BYDAY && BYMONTHDAY) return null;
    if (BYMONTHDAY && !/^-?\d+(,-?\d+)*$/.test(BYMONTHDAY)) return null;
    const [year, month, date] = first.split('-').map(Number);
    const months = FREQ === 'YEARLY' ? step * 12 : step;
    turn = (n) => {
      const begin = Date.UTC(year, (BYMONTH ? Number(BYMONTH) : month) - 1 + n * months, 1);
      const at = new Date(begin);
      const length = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
      const starts = at.getUTCDay();
      const dates = wanted
        ? wanted.flatMap(({ nth, on }) => {
            const every = [];
            for (let d = 1 + ((on - starts + 7) % 7); d <= length; d += 7) every.push(d);
            return nth ? (every.at(nth > 0 ? nth - 1 : nth) ?? []) : every;
          })
        : (BYMONTHDAY?.split(',').map(Number) ?? [date]).map((d) => (d < 0 ? length + 1 + d : d));
      return dates
        .filter((d) => d >= 1 && d <= length)
        .toSorted((a, b) => a - b)
        .map((d) => dayOf(begin + (d - 1) * DAY));
    };
  } else return null;

  const days = [];
  for (let n = 0; n < 20_000; n += 1) {
    for (const day of turn(n)) {
      if (day < first) continue;
      if (day > last || (COUNT && days.length >= Number(COUNT))) return days;
      days.push(day);
    }
    // A rule can name a day that never comes, such as February 30.
    if (turn(n).length === 0 && n > 500 && days.length === 0) return null;
  }
  return days;
}

/** An .ics file, such as a public Google calendar. */
export function readIcs(text, { from, to, zone: known }) {
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('not a calendar');
  let zone;
  const events = [];
  let inside = [];
  let event;
  for (const line of linesOf(text)) {
    if (line.name === 'BEGIN') {
      inside.push(line.value);
      if (line.value === 'VEVENT') event = { except: [] };
    } else if (line.name === 'END') {
      inside = inside.slice(0, -1);
      if (line.value === 'VEVENT' && event) events.push(event);
    } else if (line.name === 'X-WR-TIMEZONE') zone = placeZone(line.value.trim());
    else if (inside.at(-1) === 'VEVENT' && event) {
      if (line.name === 'EXDATE') event.except.push(line);
      else event[line.name] ??= line;
    }
  }
  zone ??= known;

  /** Dates of a repeating event that were moved or changed, by its id. */
  const changed = new Set(
    events.flatMap(({ UID, 'RECURRENCE-ID': of }) => {
      const at = of && dateOf(of, of.params.TZID ?? zone);
      return at ? `${UID?.value} ${at.day}` : [];
    }),
  );
  return events.flatMap((one) => {
    const start = one.DTSTART && dateOf(one.DTSTART, zone);
    const title = unescaped(one.SUMMARY?.value ?? '');
    if (!start || !title || one.STATUS?.value === 'CANCELLED') return [];
    if (one.CLASS && one.CLASS.value !== 'PUBLIC') return [];
    // Without a rule of its own the other dates are missed, so nothing is said of it.
    if (one.RDATE) return [];
    const end = one.DTEND && dateOf(one.DTEND, zone);
    // The end of a whole day is the day after it.
    const lastDay = end && (end.time || end.day <= start.day ? end.day : addDays(end.day, -1));
    const long = lastDay ? Math.max(0, Math.round((ms(lastDay) - ms(start.day)) / DAY)) : 0;
    const skip = new Set(
      one.except.flatMap(({ value }) =>
        value.split(',').flatMap((date) => dateOf({ value: date }, zone)?.day ?? []),
      ),
    );
    const days = one.RRULE ? repeats(start.day, one.RRULE.value, to, zone) : [start.day];
    const place = unescaped(one.LOCATION?.value ?? '');
    const link = one.URL?.value.trim();
    const zoneThere = placeZone(one.DTSTART.params.TZID) ?? zone;
    return (days ?? [])
      .filter(
        (day) =>
          addDays(day, long) >= from &&
          day <= to &&
          !skip.has(day) &&
          !(one.RRULE && changed.has(`${one.UID?.value} ${day}`)),
      )
      .map((day) => ({
        title,
        day,
        ...(start.time && { time: start.time }),
        ...(long > 0 && { end: addDays(day, long) }),
        ...(place && { place }),
        ...(link && { link }),
        ...(start.time && zoneThere && { zone: zoneThere }),
      }));
  });
}

const splitTime = (words) => {
  const found = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d))?/.exec(words ?? '');
  return found ? { day: found[1], time: found[2] } : null;
};

const within = ({ day, end }, { from, to }) => (end ?? day) >= from && day <= to;

const eventOf = ({ title, start, end, allDay, place, link, zone }) => {
  const event = { title: plain(title), day: start.day };
  if (start.time && !allDay) event.time = start.time;
  if (end && end.day > start.day && !(end.time === '00:00' && end.day === addDays(start.day, 1)))
    event.end = end.day;
  const where = plain(place);
  if (where) event.place = where;
  if (link) event.link = link;
  if (event.time && placeZone(zone)) event.zone = placeZone(zone);
  return event;
};

/** The Events Calendar, the most used one on WordPress: /wp-json/tribe/events/v1/events. */
export function readTribe(text, range) {
  const { events } = JSON.parse(text);
  if (!Array.isArray(events)) throw new Error('no events');
  return events
    .flatMap((one) => {
      const start = splitTime(one.start_date);
      if (!start || !one.title) return [];
      const { venue, city } = one.venue ?? {};
      return eventOf({
        title: one.title,
        start,
        end: splitTime(one.end_date),
        allDay: one.all_day,
        place: [venue, city].filter(Boolean).join(', '),
        link: one.url,
        zone: one.timezone,
      });
    })
    .filter((event) => within(event, range));
}

/** A Squarespace events page, asked with ?format=json. */
export function readSquarespace(text, range) {
  const page = JSON.parse(text);
  const zone = page.website?.timeZone;
  if (!Array.isArray(page.upcoming) || !zone) throw new Error('no events');
  return page.upcoming
    .flatMap((one) => {
      if (!one.startDate || !one.title) return [];
      const { addressTitle, addressLine1 } = one.location ?? {};
      return eventOf({
        title: one.title,
        start: wallTime(one.startDate, zone),
        end: one.endDate ? wallTime(one.endDate, zone) : null,
        place: addressTitle || addressLine1,
        link: one.fullUrl && new URL(one.fullUrl, page.website.baseUrl).href,
        zone,
      });
    })
    .filter((event) => within(event, range));
}

/** Events a page describes to search engines (schema.org, as JSON-LD). */
export function readPage(text, range, address) {
  const found = [];
  const look = (value) => {
    if (Array.isArray(value)) for (const one of value) look(one);
    else if (value && typeof value === 'object') {
      if ([value['@type']].flat().some((type) => /Event$/.test(type ?? ''))) found.push(value);
      else for (const one of Object.values(value)) look(one);
    }
  };
  for (const [, json] of text.matchAll(
    /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      look(JSON.parse(json));
    } catch {
      // Written wrong there: the other ones on the page may not be.
    }
  }
  return found
    .flatMap((one) => {
      // UTC says nothing about the time there.
      const start = /T.*Z$/.test(one.startDate ?? '') ? null : splitTime(one.startDate);
      if (!start || !one.name || /Cancelled/.test(one.eventStatus ?? '')) return [];
      const place = [one.location].flat()[0];
      let link;
      try {
        link = one.url ? new URL(one.url, address).href : undefined;
      } catch {}
      return eventOf({
        title: one.name,
        start,
        end: splitTime(one.endDate),
        allDay: start.time === '00:00',
        place: typeof place === 'string' ? place : place?.name,
        link,
      });
    })
    .filter((event) => within(event, range));
}
