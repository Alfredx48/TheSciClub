/**
 * Two fixed HogQL questions for the admin site. Each answers rows of
 * [kind, label, value] and nothing about one person: no IDs, no addresses.
 *
 * `where` is a predicate the caller has already made safe (env, cohort and
 * schema, no dates). `start` and `end` are unix seconds, end not included.
 */

const DAY = 86_400;
/** With its Z, so the PostHog project's own time zone cannot move it. */
const at = (seconds: number) => `toDateTime('${new Date(seconds * 1000).toISOString()}')`;
const list = (names: readonly string[]) => `[${names.map((name) => `'${name}'`).join(', ')}]`;
const places = (names: readonly unknown[]) => `[${names.map((_, i) => i + 1).join(', ')}]`;
const page = (path: string) => `event = '$pageview' AND properties.$pathname = '${path}'`;

const journeySteps = {
  events: [
    ['1 Home', page('/home')],
    ['2 Events', page('/events')],
    ['3 Event opened', "event = 'event_opened'"],
    ['4 RSVP confirmed', "event = 'rsvp_confirmed'"],
  ],
  peers: [
    ['1 Home', page('/home')],
    ['2 Peers', page('/peers')],
    ['3 Introduction requested', "event = 'introduction_requested'"],
  ],
  search: [
    ['1 Search', "event = 'search_submitted'"],
    ['2 Result opened', "event = 'search_result_opened'"],
  ],
} as const;

/**
 * Visits that reached each step, having done the ones before it in order.
 * Other screens in between are fine. Every step has a row, 0 included.
 */
export function journeys(where: string, start: number, end: number): string {
  const steps = Object.entries(journeySteps).flatMap(([kind, all]) =>
    all.map(([label, done], i) => ({
      kind,
      label,
      done,
      times: `${kind}_${i + 1}`,
      first: i === 0,
    })),
  );
  // A step's times count only from the earliest time the step before it did.
  const reached = steps.map(({ times, first }, i) => {
    if (first) return `${times} AS ${times}_in`;
    const before = `${steps[i - 1]?.times}_in`;
    return `arrayFilter(t -> length(${before}) > 0 AND t >= arrayMin(${before}), ${times}) AS ${times}_in`;
  });
  return `SELECT
  ${list(steps.map((step) => step.kind))}[n] AS kind,
  ${list(steps.map((step) => step.label))}[n] AS label,
  counts[n] AS value
FROM (
  SELECT [${steps.map(({ times }) => `countIf(length(${times}_in) > 0)`).join(', ')}] AS counts
  FROM (
    SELECT ${reached.join(',\n      ')}
    FROM (
      SELECT properties.$session_id AS visit,
        ${steps.map(({ times, done }) => `groupArrayIf(timestamp, ${done}) AS ${times}`).join(',\n        ')}
      FROM events
      WHERE (${where}) AND timestamp >= ${at(start)} AND timestamp < ${at(end)}
        AND coalesce(properties.$session_id, '') != ''
      GROUP BY visit
    )
  )
)
ARRAY JOIN ${places(steps)} AS n
ORDER BY n LIMIT ${steps.length}`;
}

const returnDays = [1, 7, 30] as const;
const features = [
  'event_opened',
  'rsvp_confirmed',
  'post_published',
  'reaction_added',
  'chat_opened',
  'message_sent',
  'peer_opened',
  'introduction_requested',
  'search_submitted',
  'invite_shared',
] as const;
/** A first use counts as returned to if a screen was opened on one of this many later days. */
const FEATURE_DAYS = 7;

/**
 * Who came back. Days are UTC days and a return is a screen opened.
 *
 * Somebody is counted in the window where the day they are asked about ends,
 * not the one they were first seen in. Otherwise a 7-day window could never
 * have a day 30. So each person is in one window only for each number, and
 * nobody is counted before they have had the whole time to return.
 *
 * It reads everything before `end`, so that "first" is the first ever.
 * `retention` and `feature` have no row where nobody is old enough: that is
 * not 0%. `eligible` always has its three.
 */
export function retention(where: string, start: number, end: number): string {
  const due = (first: string, days: number) =>
    `(${first} + ${days + 1}) * ${DAY} > ${start} AND (${first} + ${days + 1}) * ${DAY} <= ${end}`;
  const day = `intDiv(toUnixTimestamp(timestamp), ${DAY})`;
  const people = `SELECT distinct_id,
      groupUniqArrayIf(${day}, event = '$pageview') AS days,
      [${features.map((event) => `minIf(${day}, event = '${event}')`).join(', ')}] AS uses
    FROM events
    WHERE (${where}) AND timestamp < ${at(end)}
      AND event IN ('$pageview', ${features.map((event) => `'${event}'`).join(', ')})
    GROUP BY distinct_id`;
  const cohorts = `SELECT
      [${returnDays.map((n) => `countIf(${due('first_day', n)})`).join(', ')}] AS sizes,
      [${returnDays.map((n) => `countIf(${due('first_day', n)} AND has(days, first_day + ${n}))`).join(', ')}] AS returned
    FROM (SELECT days, arrayMin(days) AS first_day FROM (${people}) WHERE length(days) > 0)`;
  const labels = list(returnDays.map(String));
  return `SELECT kind, label, value FROM (
  SELECT 'retention' AS kind, ${labels}[n] AS label, n AS place,
    toFloat(round(100 * returned[n] / sizes[n], 1)) AS value
  FROM (${cohorts})
  ARRAY JOIN ${places(returnDays)} AS n
  WHERE sizes[n] > 0
  UNION ALL
  SELECT 'eligible' AS kind, ${labels}[n] AS label, n AS place, toFloat(sizes[n]) AS value
  FROM (${cohorts})
  ARRAY JOIN ${places(returnDays)} AS n
  UNION ALL
  SELECT 'feature' AS kind, ${list(features)}[n] AS label, n AS place,
    toFloat(round(100 * countIf(arrayExists(d -> d > used AND d <= used + ${FEATURE_DAYS}, days)) / count(), 1)) AS value
  FROM (
    SELECT n, days, uses[n] AS used FROM (${people})
    ARRAY JOIN ${places(features)} AS n
  )
  WHERE used > 0 AND ${due('used', FEATURE_DAYS)}
  GROUP BY n
)
ORDER BY kind, place LIMIT ${returnDays.length * 2 + features.length}`;
}
