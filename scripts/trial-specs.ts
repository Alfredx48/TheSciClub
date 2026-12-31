/**
 * What the tests-only analytics trial sets up in PostHog, as the exact tool
 * calls to make: `node scripts/trial-specs.ts` prints them in order. It sends
 * nothing itself.
 *
 * `{{...}}` in a call is an ID an earlier call returned, or one only the
 * account's owner has. None of them belong in this file.
 */
import type { TrialAction } from '../src/lib/trial-contract.ts';

// The names the gateway sends (cloudflare/trial-capture.ts).
const LABEL_FLAG = 'trial-events-label';
const TIP_FLAG = 'trial-events-tip';
const SITE = 'https://tests.thesciclub.com';

type EventName =
  | TrialAction
  | '$pageview'
  | '$pageleave'
  | '$autocapture'
  | '$web_vitals'
  | '$exception'
  | '$feature_flag_called'
  | 'screen_ready'
  | 'survey shown'
  | 'survey sent'
  | 'survey dismissed';

const is = (key: string, value: string) => ({
  key,
  operator: 'exact',
  type: 'event',
  value: [value],
});
type Filter = ReturnType<typeof is>;

// The old tests counter wrote to the same project, without these two.
const trial = [is('env', 'tests'), is('schema_version', '1')];

/**
 * Who a chart counts. The gateway marks a visit `qa` unless its member is on
 * the approved list, so everything from before signing in is `qa`, and so is
 * a member who joined a minute ago. The two IDs are never linked. Only the
 * first of these is a count of testers; `insight` names the rest "QA only".
 */
export const populations = {
  testers: {
    who: 'Approved testers who said yes once signed in',
    filters: [...trial, is('qa', 'false'), is('member', 'true')],
  },
  unclassified: {
    who: 'Not an approved tester, said yes once signed in',
    filters: [...trial, is('qa', 'true'), is('member', 'true')],
  },
  anonymous: {
    who: 'Visits with no member ID: signed out, or the ID could not be checked',
    filters: [...trial, is('qa', 'true'), is('member', 'false')],
  },
  mixed: { who: 'Every visit, testers and not', filters: trial },
};
type Population = keyof typeof populations;

const windows = {
  '-2d': 'Last 2 days',
  '-3d': 'Last 3 days',
  '-7d': 'Last 7 days',
  '-30d': 'Last 30 days',
  '-8w': 'Last 8 weeks',
};

type Size = 'number' | 'chart' | 'wide';
/** Grid boxes. PostHog stacks a phone's from the same order and heights. */
const sizes: Record<Size, { w: number; h: number }> = {
  number: { w: 6, h: 3 },
  chart: { w: 6, h: 5 },
  wide: { w: 12, h: 7 },
};

export interface Insight {
  key: string;
  name: string;
  description: string;
  population: Population;
  size: Size;
  query: { kind: string; source: Record<string, unknown> } & Record<string, unknown>;
  /** In the shut group: for checking the trial, not for reading. */
  check?: boolean;
}

interface Asked {
  name: string;
  /** What the chart says, and what it cannot. */
  says: string;
  /** What one of the number is. */
  unit: string;
  population?: Population;
  since?: keyof typeof windows;
  size?: Size;
}

function insight(
  key: string,
  asked: Asked,
  source: (filters: Filter[], since: string) => Record<string, unknown>,
  node: Record<string, unknown> = {},
): Insight {
  const { name, says, unit, population = 'testers', since = '-7d', size = 'chart' } = asked;
  const { who, filters } = populations[population];
  const qa = population !== 'testers';
  return {
    key,
    name: qa ? `QA only: ${name}` : name,
    description: `${says} ${who}. ${qa ? 'Checks the trial. Not a count of real people. ' : ''}Each number is ${unit}. ${windows[since]}.`,
    population,
    size,
    ...(qa ? { check: true } : {}),
    query: { kind: 'InsightVizNode', ...node, source: source(filters, since) },
  };
}

const shared = (filters: Filter[], since: string) => ({
  properties: filters,
  dateRange: { date_from: since },
  // Ours say it all. Left out, the project's own setting would decide.
  filterTestAccounts: false,
});

const count = (event: EventName, more: Record<string, unknown> = {}) => ({
  kind: 'EventsNode',
  event,
  math: 'total',
  ...more,
});
const property = (event: EventName, math: 'median' | 'p75' | 'p95', key: string, name?: string) =>
  count(event, { math, math_property: key, ...(name ? { custom_name: name } : {}) });

type Display = 'BoldNumber' | 'Metric' | 'ActionsLineGraph' | 'ActionsBarValue';
interface Trend {
  series: Record<string, unknown>[];
  display: Display;
  by?: string | { property: string; type: 'hogql' };
  interval?: 'hour' | 'day' | 'week';
  only?: Record<string, unknown>[];
  format?: 'duration_ms' | 'percentage';
}
/** Fewer is better, so a rise is red. */
const badWhenUp = { metricChangeIncreaseColor: '#db3707', metricChangeDecreaseColor: '#388600' };

function trends(key: string, asked: Asked, trend: Trend): Insight {
  const { series, display, by, interval = 'day', only = [], format } = trend;
  const lines = display === 'ActionsLineGraph' && (series.length > 1 || by !== undefined);
  return insight(key, asked, (filters, since) => ({
    kind: 'TrendsQuery',
    series,
    interval,
    ...shared(filters, since),
    ...(only.length ? { properties: [...filters, ...only] } : {}),
    ...(by
      ? {
          breakdownFilter: {
            breakdowns: [typeof by === 'string' ? { property: by, type: 'event' } : by],
            breakdown_limit: 12,
          },
        }
      : {}),
    ...(display === 'Metric' ? { compareFilter: { compare: true } } : {}),
    trendsFilter: {
      display,
      ...(lines ? { showLegend: true } : {}),
      ...(display === 'ActionsBarValue' ? { showValuesOnSeries: true } : {}),
      ...(format ? { aggregationAxisFormat: format } : {}),
      ...(asked.unit.startsWith('failures') ? badWhenUp : {}),
    },
  }));
}

function funnel(
  key: string,
  asked: Asked,
  steps: EventName[],
  within: { hours: number; per: 'visit' | 'person' },
  more: { filter?: Record<string, unknown>; steps?: Record<string, unknown>[] } = {},
): Insight {
  return insight(key, asked, (filters, since) => ({
    kind: 'FunnelsQuery',
    series: steps.map((event, i) => ({ kind: 'EventsNode', event, ...more.steps?.[i] })),
    ...shared(filters, since),
    ...more.filter,
    funnelsFilter: {
      funnelVizType: 'steps',
      funnelOrderType: 'ordered',
      funnelWindowInterval: within.hours,
      funnelWindowIntervalUnit: 'hour',
      // Side by side bars do not fit a phone.
      layout: 'horizontal',
      ...(within.per === 'visit' ? { funnelAggregateByHogQL: 'properties.$session_id' } : {}),
      ...(more.filter ? { breakdownAttributionType: 'step', breakdownAttributionValue: 0 } : {}),
    },
  }));
}

function retention(key: string, asked: Asked, period: 'Day' | 'Week', totalIntervals: number) {
  const opened = { id: '$pageview', name: '$pageview', type: 'events' };
  return insight(key, { size: 'wide', ...asked }, (filters, since) => ({
    kind: 'RetentionQuery',
    ...shared(filters, since),
    retentionFilter: {
      period,
      totalIntervals,
      targetEntity: opened,
      returningEntity: opened,
      retentionType: 'retention_first_time',
      retentionReference: 'total',
    },
  }));
}

/**
 * A question in SQL, for what no built-in chart asks. It reads everything
 * since the trial began, so that "first" is the first the trial ever saw,
 * and each query keeps to its own window.
 */
function sql(key: string, asked: Asked, query: string, display: string, chart = {}): Insight {
  return insight(
    key,
    asked,
    (properties) => ({
      kind: 'HogQLQuery',
      query,
      filters: { properties, dateRange: { date_from: 'all' }, filterTestAccounts: false },
    }),
    { kind: 'DataVisualizationNode', display, ...chart },
  );
}
/** One row a step: how many people, and what part of the first step they are. */
const steps = (names: string[], from: string) => `SELECT
  [${names.map((name) => `'${name}'`).join(', ')}][n] AS step,
  counts[n] AS people,
  if(counts[1] = 0, 0, round(100 * counts[n] / counts[1])) AS percent
FROM (${from})
ARRAY JOIN [${names.map((_, i) => i + 1).join(', ')}] AS n
ORDER BY n LIMIT ${names.length}`;

/**
 * A later visit starts after the first one ended, so two devices open at
 * once are not a return.
 */
const FIRST_RETURN = steps(
  ['1. First visit', '2. Came back another time'],
  `SELECT [count(), countIf(returned)] AS counts FROM (
    SELECT distinct_id,
      min(started) AS first_seen,
      argMin(ended, started) AS first_ended,
      arrayExists(t -> t > first_ended, groupArray(started)) AS returned
    FROM (
      SELECT distinct_id, properties.$session_id AS visit,
        min(timestamp) AS started, max(timestamp) AS ended
      FROM events WHERE {filters} GROUP BY distinct_id, visit
    ) GROUP BY distinct_id HAVING first_seen >= now() - INTERVAL 30 DAY
  )`,
);

/** Each person once, by the first time the trial saw them do each step. */
const FIRST_MESSAGE = steps(
  ['1. First opened a chat', '2. First tried to send', '3. First message sent'],
  `SELECT [count(), countIf(tried), countIf(tried AND sent)] AS counts FROM (
    SELECT distinct_id,
      minIf(timestamp, event = 'chat_opened') AS opened_at,
      minIf(timestamp, event = 'message_started') AS tried_at,
      minIf(timestamp, event = 'message_sent') AS sent_at,
      countIf(event = 'message_started') > 0 AND tried_at >= opened_at AS tried,
      countIf(event = 'message_sent') > 0 AND sent_at >= tried_at AS sent
    FROM events
    WHERE event IN ('chat_opened', 'message_started', 'message_sent') AND {filters}
    GROUP BY distinct_id
    HAVING countIf(event = 'chat_opened') > 0 AND opened_at >= now() - INTERVAL 30 DAY
  )`,
);

/**
 * Visits over for half an hour, by the last screen the trial counted in them.
 * Anything counted keeps a visit open, not only a page: somebody may sit on
 * one screen for an hour. An event with no session belongs to no visit, and
 * without coalesce PostHog's != would let a missing one through.
 */
const LAST_SCREEN = `SELECT screen, count() AS visits FROM (
  SELECT properties.$session_id AS visit,
    argMaxIf(properties.$pathname, timestamp, event = '$pageview') AS screen
  FROM events
  WHERE coalesce(properties.$session_id, '') != ''
    AND timestamp >= now() - INTERVAL 30 DAY AND {filters}
  GROUP BY visit
  HAVING countIf(event = '$pageview') > 0 AND max(timestamp) < now() - INTERVAL 30 MINUTE
) GROUP BY screen ORDER BY visits DESC LIMIT 12`;

/** Fewer visits than this in three days is too few to call a drop unusual. */
const ENOUGH_VISITS = 20;
/**
 * The last three days against the same three days of the week, one to three
 * weeks back, so that a weekend is measured against weekends. Only weeks the
 * trial was already running for are in the average.
 */
const VISITS_DROP = `SELECT if(weeks < 1 OR usual < ${ENOUGH_VISITS}, 0,
  greatest(0, round(100 * (1 - recent / usual)))) AS drop_percent
FROM (
  SELECT recent, least(3, intDiv(oldest - 72, 168)) AS weeks,
    if(weeks < 1, 0,
      (if(weeks >= 1, week1, 0) + if(weeks >= 2, week2, 0) + if(weeks >= 3, week3, 0)) / weeks
    ) AS usual
  FROM (
    SELECT
      uniqIf(visit, hours < 72) AS recent,
      uniqIf(visit, hours >= 168 AND hours < 240) AS week1,
      uniqIf(visit, hours >= 336 AND hours < 408) AS week2,
      uniqIf(visit, hours >= 504 AND hours < 576) AS week3,
      max(hours) AS oldest
    FROM (
      SELECT properties.$session_id AS visit, dateDiff('hour', timestamp, now()) AS hours
      FROM events WHERE event = '$pageview' AND {filters}
    )
  )
) LIMIT 1`;

/**
 * Whole days only, so the number does not start each morning a day short.
 * The filters are on every page read, so a day before being approved is no day.
 */
const VERY_ACTIVE = `SELECT countIf(days >= 5) AS testers FROM (
  SELECT distinct_id, uniq(toStartOfDay(timestamp)) AS days
  FROM events
  WHERE event = '$pageview' AND {filters}
    AND timestamp >= toStartOfDay(now()) - INTERVAL 7 DAY AND timestamp < toStartOfDay(now())
  GROUP BY distinct_id
) LIMIT 1`;

const FAILURES = ['post_failed', 'rsvp_failed', 'message_failed', 'profile_save_failed'] as const;
/**
 * PostHog writes this list on every error it stores, from the types in
 * $exception_list, and counts from 1. Ours holds one: the gateway's fixed code.
 */
const exceptionKind = { property: 'properties.$exception_types[1]', type: 'hogql' } as const;
const vital = (metric: string) =>
  property('$web_vitals', 'p75', `$web_vitals_${metric}_value`, metric);

const WELCOME = [
  'onboarding_started',
  'onboarding_step_completed',
  'onboarding_completed',
] as const;
const sources: Trend = {
  series: [count('$pageview', { math: 'unique_session' })],
  by: 'referrer_class',
  only: [{ ...is('referrer_class', 'internal'), operator: 'is_not' }],
  display: 'ActionsBarValue',
};

export interface Dashboard {
  key: string;
  name: string;
  description: string;
  /** Read last, so the numbers come first on a phone. */
  note: string;
  insights: Insight[];
}

export const dashboards: Dashboard[] = [
  {
    key: 'overview',
    name: 'Trial: Overview',
    description: 'Is anybody using the test site, and is anything failing? Start here.',
    note: 'Testers who said yes to analytics only, so real use is higher. Chat is counted as actions and never as a screen. The group marked "QA only" below is for checking the trial and is not a count of testers.',
    insights: [
      trends(
        'active-week',
        {
          name: 'Testers this week',
          says: 'How many people opened a screen.',
          unit: 'people, each once',
          size: 'number',
        },
        { series: [count('$pageview', { math: 'dau' })], display: 'BoldNumber' },
      ),
      trends(
        'visits-week',
        {
          name: 'Visits this week',
          says: 'A visit ends after 30 minutes away.',
          unit: 'visits, each once',
          size: 'number',
        },
        { series: [count('$pageview', { math: 'unique_session' })], display: 'BoldNumber' },
      ),
      trends(
        'failed-week',
        {
          name: 'Actions that failed',
          says: 'Posts, RSVPs, messages and profile saves the app could not finish.',
          unit: 'failures',
          size: 'number',
        },
        {
          series: [
            {
              kind: 'GroupNode',
              operator: 'OR',
              name: 'Failed actions',
              math: 'total',
              nodes: FAILURES.map((event) => count(event)),
            },
          ],
          display: 'Metric',
        },
      ),
      trends(
        'errors-week',
        {
          name: 'App errors',
          says: 'Errors the app reported about itself, against the week before.',
          unit: 'failures, one tester can have many',
          size: 'number',
        },
        { series: [count('$exception')], display: 'Metric' },
      ),
      trends(
        'active-daily',
        {
          name: 'Testers each day',
          says: 'Is use going up or down?',
          unit: 'people, each once a day',
          since: '-30d',
        },
        { series: [count('$pageview', { math: 'dau' })], display: 'ActionsLineGraph' },
      ),
      trends(
        'done-week',
        {
          name: 'What testers got done',
          says: 'Finished actions only. Anonymous posts are never counted.',
          unit: 'actions',
        },
        {
          series: (
            [
              'post_published',
              'reaction_added',
              'rsvp_confirmed',
              'message_sent',
              'introduction_requested',
              'profile_saved',
            ] as const
          ).map((event) => count(event)),
          display: 'ActionsBarValue',
        },
      ),
      trends(
        'platforms',
        {
          name: 'Web, installed app or store app',
          says: 'Where testers open it. One person can be in two bars.',
          unit: 'people',
          since: '-30d',
        },
        {
          series: [count('$pageview', { math: 'dau' })],
          by: 'platform',
          display: 'ActionsBarValue',
        },
      ),
      trends(
        'devices',
        {
          name: 'Phone, tablet or computer',
          says: 'What testers hold. One person can be in two bars.',
          unit: 'people',
          since: '-30d',
        },
        {
          series: [count('$pageview', { math: 'dau' })],
          by: 'device',
          display: 'ActionsBarValue',
        },
      ),
      trends(
        'app-versions',
        {
          name: 'Which app version people are on',
          says: 'Store app versions. The website has none, and shows as none.',
          unit: 'people',
        },
        {
          series: [count('$pageview', { math: 'dau' })],
          by: 'app_version',
          display: 'ActionsBarValue',
        },
      ),
      sql(
        'visits-drop',
        {
          name: 'Visits below usual',
          says: `The last 3 days against the same weekdays before. 0 is no drop, or under ${ENOUGH_VISITS} visits usually, too few to judge.`,
          unit: 'percent fewer visits',
          since: '-30d',
          size: 'number',
        },
        VISITS_DROP,
        'BoldNumber',
      ),
      insight(
        'received',
        {
          name: 'Anything arriving?',
          says: 'Zero means the trial is broken or switched off. An alert can watch this.',
          unit: 'events',
          population: 'mixed',
          since: '-3d',
          size: 'number',
        },
        (properties, since) => ({
          kind: 'HogQLQuery',
          query: 'SELECT count() AS received FROM events WHERE {filters} LIMIT 1',
          filters: { properties, dateRange: { date_from: since }, filterTestAccounts: false },
        }),
        { kind: 'DataVisualizationNode', display: 'BoldNumber' },
      ),
      trends(
        'received-by-kind',
        {
          name: 'Test visits against testers',
          says: 'True is our own or not yet approved, false is an approved tester.',
          unit: 'events',
          population: 'mixed',
        },
        {
          series: [{ kind: 'EventsNode', event: null, math: 'total' }],
          by: 'qa',
          display: 'ActionsBarValue',
        },
      ),
    ],
  },
  {
    key: 'growth',
    name: 'Trial: Growth',
    description: 'Do people who start joining get in, and how do they get here?',
    note: 'Testers only, except in the group marked "QA only". Nobody is known to be a tester before signing in, or in their first minutes as a member, so signing up can only be checked there and never counted as real people. What somebody did before and after signing in is never joined. A yes given signed out ends at signing in: each member is asked for their own, and nothing from before it is counted.',
    insights: [
      sql(
        'first-return',
        {
          name: 'From a first visit to a second',
          says: 'First seen by the trial, not when they joined. Somebody first seen today has had no time to return.',
          unit: 'people, each once',
          since: '-30d',
        },
        FIRST_RETURN,
        'ActionsTable',
      ),
      trends(
        'sources',
        {
          name: 'Where testers came from',
          says: 'The kind of site only.',
          unit: 'visits',
          since: '-30d',
        },
        sources,
      ),
      funnel(
        'onboarding-funnel',
        {
          name: 'Where the welcome questions stop',
          says: 'Only accounts approved, and saying yes, before the first question was answered, so few. The middle step is any one question.',
          unit: 'people, within a week',
          since: '-30d',
        },
        [...WELCOME],
        { hours: 24 * 7, per: 'person' },
      ),
      trends(
        'joined',
        {
          name: 'Signed in from the Join screen',
          says: 'Against the 30 days before. Not proof of a new account: a member can sign in there too.',
          unit: 'sign-ins',
          population: 'anonymous',
          since: '-30d',
          size: 'number',
        },
        { series: [count('join_completed')], display: 'Metric' },
      ),
      trends(
        'login-failed',
        {
          name: 'Log-ins that failed',
          says: 'Every failed try, so one person can add several.',
          unit: 'failures',
          population: 'anonymous',
          since: '-30d',
          size: 'number',
        },
        { series: [count('login_failed')], display: 'Metric' },
      ),
      funnel(
        'signup-funnel',
        {
          name: 'Where joining stops',
          says: 'The last step is a sign-in from that screen, not proof of a new account. Leaving for the Google or Apple page, or finishing on another device, looks like stopping.',
          unit: 'devices, within a day',
          population: 'anonymous',
          since: '-30d',
        },
        ['signup_opened', 'join_started', 'join_completed'],
        { hours: 24, per: 'person' },
      ),
      funnel(
        'onboarding-unclassified',
        {
          name: 'Where the welcome questions stop',
          says: 'New members, before anybody could approve them. Whoever said yes after the first question is left out. The middle step is any one question.',
          unit: 'accounts, within a week',
          population: 'unclassified',
          since: '-30d',
        },
        [...WELCOME],
        { hours: 24 * 7, per: 'person' },
      ),
      trends(
        'sources-anonymous',
        {
          name: 'Where signed-out visits came from',
          says: 'The kind of site only. Sign-in is not a counted screen, so many are missing.',
          unit: 'visits',
          population: 'anonymous',
          since: '-30d',
        },
        sources,
      ),
      trends(
        'invites',
        {
          name: 'Invites',
          says: 'Made, shared and accepted. Not the same invites followed through.',
          unit: 'actions',
          since: '-30d',
        },
        {
          series: (['invite_created', 'invite_shared', 'invite_accepted'] as const).map((event) =>
            count(event),
          ),
          display: 'ActionsBarValue',
        },
      ),
    ],
  },
  {
    key: 'engagement',
    name: 'Trial: Engagement',
    description: 'Which screens hold people, where they go next, and what they press.',
    note: 'Eleven screens are counted. Chat, sign-in, other members and admin are not. Events of every kind share one line. The survey and the two shortcut wordings are at the end.',
    insights: [
      trends(
        'screens',
        {
          name: 'Most opened screens',
          says: 'Coming back to a screen counts again.',
          unit: 'openings',
        },
        { series: [count('$pageview')], by: '$pathname', display: 'ActionsBarValue' },
      ),
      trends(
        'time-on-screen',
        {
          name: 'Time on each screen',
          says: 'The middle visit, with the app in front.',
          unit: 'time per opening',
        },
        {
          series: [property('$pageleave', 'median', 'visible_ms')],
          by: '$pathname',
          display: 'ActionsBarValue',
          format: 'duration_ms',
        },
      ),
      trends(
        'scroll-depth',
        {
          name: 'How far people scroll',
          says: 'The middle opening of each screen.',
          unit: 'percent of the screen reached',
        },
        {
          series: [property('$pageleave', 'median', 'scroll_depth_pct')],
          by: '$pathname',
          display: 'ActionsBarValue',
          format: 'percentage',
        },
      ),
      trends(
        'buttons',
        {
          name: 'Most pressed buttons',
          says: 'Only buttons we named. Never their words.',
          unit: 'presses',
        },
        { series: [count('$autocapture')], by: 'control_id', display: 'ActionsBarValue' },
      ),
      insight(
        'paths',
        {
          name: 'Where people go after Home',
          says: 'Stopping here is not proof of leaving: Chat is not shown.',
          unit: 'moves between screens',
          since: '-30d',
          size: 'wide',
        },
        (filters, since) => ({
          kind: 'PathsQuery',
          ...shared(filters, since),
          pathsFilter: {
            includeEventTypes: ['$pageview'],
            startPoint: `${SITE}/home`,
            stepLimit: 4,
            edgeLimit: 20,
          },
        }),
      ),
      sql(
        'last-screen',
        {
          name: 'Last screen of a visit',
          says: 'Where the trial last saw them, not why they left. Chat is not a counted screen.',
          unit: 'visits',
          since: '-30d',
        },
        LAST_SCREEN,
        'ActionsBarValue',
        {
          chartSettings: { xAxis: { column: 'screen' }, yAxis: [{ column: 'visits' }] },
        },
      ),
      funnel(
        'shortcut-funnel',
        {
          name: 'Which Events shortcut works better',
          says: 'Control: "See upcoming events". Variant: "Find something to do". A small group cannot settle it.',
          unit: 'people, within a day of seeing it',
          since: '-30d',
        },
        ['$feature_flag_called', 'events_shortcut_opened'],
        { hours: 24, per: 'person' },
        {
          filter: {
            breakdownFilter: { breakdown: '$feature_flag_response', breakdown_type: 'event' },
          },
          steps: [{ properties: [is('$feature_flag', LABEL_FLAG)] }],
        },
      ),
      trends(
        'survey',
        {
          name: 'Is it easy to find what you want?',
          says: 'Asked once on each device.',
          unit: 'answers',
          since: '-30d',
        },
        {
          series: [count('survey sent')],
          by: '$survey_response_{{survey.question.id}}',
          only: [is('$survey_id', '{{survey.id}}')],
          display: 'ActionsBarValue',
        },
      ),
      trends(
        'survey-reach',
        {
          name: 'How many answered the question',
          says: 'Seen, answered, or closed with "Not now".',
          unit: 'people',
          since: '-30d',
        },
        {
          series: (['survey shown', 'survey sent', 'survey dismissed'] as const).map((event) =>
            count(event, { math: 'dau' }),
          ),
          only: [is('$survey_id', '{{survey.id}}')],
          display: 'ActionsBarValue',
        },
      ),
    ],
  },
  {
    key: 'events',
    name: 'Trial: Events',
    description: 'Do people who open an event RSVP, and does the RSVP go through?',
    note: 'No chart knows which event it was. An RSVP from the list never opened the event, so it is in the counts and not in the steps.',
    insights: [
      trends(
        'rsvps',
        {
          name: 'RSVPs made',
          says: 'Saved answers, against the 30 days before. Changing one counts again.',
          unit: 'answers',
          since: '-30d',
          size: 'number',
        },
        { series: [count('rsvp_confirmed')], display: 'Metric' },
      ),
      trends(
        'rsvps-failed',
        {
          name: 'RSVPs that failed',
          says: 'The app could not save the answer.',
          unit: 'failures',
          since: '-30d',
          size: 'number',
        },
        { series: [count('rsvp_failed')], display: 'Metric' },
      ),
      funnel(
        'rsvp-funnel',
        {
          name: 'From opening an event to an RSVP',
          says: 'Same visit, but not always the same event.',
          unit: 'visits, within an hour',
          since: '-30d',
        },
        ['event_opened', 'rsvp_started', 'rsvp_confirmed'],
        { hours: 1, per: 'visit' },
      ),
      trends(
        'rsvps-daily',
        {
          name: 'RSVPs made and taken back',
          says: 'Which days people decide.',
          unit: 'answers a day',
          since: '-30d',
        },
        {
          series: [count('rsvp_confirmed'), count('rsvp_cancelled')],
          display: 'ActionsLineGraph',
        },
      ),
      trends(
        'events-opened-from',
        {
          name: 'Where events get opened',
          says: 'The screen somebody was on. Screens we do not count show as none.',
          unit: 'openings',
          since: '-30d',
        },
        { series: [count('event_opened')], by: '$pathname', display: 'ActionsBarValue' },
      ),
      trends(
        'events-created',
        {
          name: 'Events added',
          says: 'A repeating event counts once.',
          unit: 'events a week',
          since: '-8w',
        },
        { series: [count('event_created')], interval: 'week', display: 'ActionsLineGraph' },
      ),
    ],
  },
  {
    key: 'chat',
    name: 'Trial: Chat',
    description: 'Do messages and posts go through? Counts only, never who or what.',
    note: 'No chart knows the chat, who was in it or a word of it. Anonymous posts are not counted at all.',
    insights: [
      trends(
        'messages',
        {
          name: 'Messages sent',
          says: 'Against the 30 days before.',
          unit: 'messages',
          since: '-30d',
          size: 'number',
        },
        { series: [count('message_sent')], display: 'Metric' },
      ),
      trends(
        'messages-failed',
        {
          name: 'Messages that failed',
          says: 'The app could not send it.',
          unit: 'failures',
          since: '-30d',
          size: 'number',
        },
        { series: [count('message_failed')], display: 'Metric' },
      ),
      sql(
        'first-message',
        {
          name: 'From a first chat to a first message',
          says: 'The first times the trial saw, so an older member can look new. Many people only read.',
          unit: 'people, each once',
          since: '-30d',
        },
        FIRST_MESSAGE,
        'ActionsTable',
      ),
      funnel(
        'message-funnel',
        {
          name: 'Visits that open a chat and send',
          says: 'Many people only read, which is not a problem.',
          unit: 'visits, within an hour',
          since: '-30d',
        },
        ['chat_opened', 'message_started', 'message_sent'],
        { hours: 1, per: 'visit' },
      ),
      trends(
        'senders-daily',
        {
          name: 'People who sent a message',
          says: 'Is Chat a few people or many?',
          unit: 'people, each once a day',
          since: '-30d',
        },
        { series: [count('message_sent', { math: 'dau' })], display: 'ActionsLineGraph' },
      ),
      trends(
        'posts',
        {
          name: 'Posts and replies',
          says: 'Started, went out, failed, and reactions.',
          unit: 'actions',
          since: '-30d',
        },
        {
          series: (
            ['post_started', 'post_published', 'post_failed', 'reaction_added'] as const
          ).map((event) => count(event)),
          display: 'ActionsBarValue',
        },
      ),
    ],
  },
  {
    key: 'retention',
    name: 'Trial: Retention',
    description: 'Do testers return, and how often?',
    note: 'First seen means since the trial began, not when somebody joined. Two weeks is too short for the monthly lines. Inactive never means somebody left the club.',
    insights: [
      trends(
        'active-month',
        {
          name: 'Testers this month',
          says: 'How many people opened a screen.',
          unit: 'people, each once',
          since: '-30d',
          size: 'number',
        },
        { series: [count('$pageview', { math: 'dau' })], display: 'BoldNumber' },
      ),
      insight(
        'days-active',
        {
          name: 'How many days a week people come',
          says: 'Each bar is a number of days. Today counts as one.',
          unit: 'people',
        },
        (filters, since) => ({
          kind: 'StickinessQuery',
          series: [count('$pageview')],
          interval: 'day',
          ...shared(filters, since),
          stickinessFilter: { display: 'ActionsBar' },
        }),
      ),
      sql(
        'very-active',
        {
          name: 'Very active testers',
          says: 'Opened a screen on 5 or more of the last 7 full days, so not today. Only days since being approved count.',
          unit: 'people, each once',
          size: 'number',
        },
        VERY_ACTIVE,
        'BoldNumber',
      ),
      trends(
        'active-rolling',
        {
          name: 'Daily, weekly and monthly testers',
          says: 'Each day looks back 1, 7 or 30 days.',
          unit: 'people',
          since: '-30d',
        },
        {
          series: [
            count('$pageview', { math: 'dau', custom_name: '1 day' }),
            count('$pageview', { math: 'weekly_active', custom_name: '7 days' }),
            count('$pageview', { math: 'monthly_active', custom_name: '30 days' }),
          ],
          display: 'ActionsLineGraph',
        },
      ),
      insight(
        'lifecycle',
        {
          name: 'New, returning and gone quiet',
          says: 'Below the line is active the week before and not this one.',
          unit: 'people a week',
          since: '-8w',
        },
        (filters, since) => ({
          kind: 'LifecycleQuery',
          series: [count('$pageview')],
          interval: 'week',
          ...shared(filters, since),
          lifecycleFilter: { showLegend: true },
        }),
      ),
      retention(
        'daily-return',
        {
          name: 'Back within two weeks',
          says: 'Of people first seen on a day, how many opened it again each day after.',
          unit: 'people',
          since: '-30d',
        },
        'Day',
        15,
      ),
      retention(
        'weekly-return',
        {
          name: 'Back week after week',
          says: 'Read week 1 and week 4. Empty until that many weeks have passed.',
          unit: 'people',
          since: '-8w',
        },
        'Week',
        8,
      ),
    ],
  },
  {
    key: 'errors-speed',
    name: 'Trial: Errors and Speed',
    description: 'What breaks, in which version, and which screens are slow.',
    note: "What the phone saw. A slow database or a server fault can only be read in the club's own tools. An error shows its kind and place in the code, never its words. Good: LCP under 2500 ms, CLS under 0.1.",
    insights: [
      trends(
        'errors',
        {
          name: 'App errors this week',
          says: 'Against the week before.',
          unit: 'failures',
          size: 'number',
        },
        { series: [count('$exception')], display: 'Metric' },
      ),
      trends(
        'errors-people',
        {
          name: 'Testers who met an error',
          says: 'Many errors from one phone still count once.',
          unit: 'people, each once',
          size: 'number',
        },
        { series: [count('$exception', { math: 'dau' })], display: 'BoldNumber' },
      ),
      trends(
        'errors-hourly',
        {
          name: 'Errors each hour',
          says: 'An alert can watch for more than 10 in an hour.',
          unit: 'failures an hour',
          since: '-2d',
        },
        { series: [count('$exception')], interval: 'hour', display: 'ActionsLineGraph' },
      ),
      trends(
        'errors-kind',
        { name: 'Kinds of error', says: 'Broad kinds only.', unit: 'failures' },
        { series: [count('$exception')], by: exceptionKind, display: 'ActionsBarValue' },
      ),
      trends(
        'errors-release',
        {
          name: 'Errors by version',
          says: 'A busy version has more of everything, so compare its testers too.',
          unit: 'failures',
        },
        { series: [count('$exception')], by: 'release', display: 'ActionsBarValue' },
      ),
      trends(
        'failed-kinds',
        {
          name: 'Which actions fail',
          says: 'Something somebody tried and could not do.',
          unit: 'failures',
        },
        { series: FAILURES.map((event) => count(event)), display: 'ActionsBarValue' },
      ),
      trends(
        'ready',
        {
          name: 'Time until a screen is ready',
          says: 'Middle, slowest quarter and slowest twentieth.',
          unit: 'time per opening',
          since: '-30d',
        },
        {
          series: [
            property('screen_ready', 'median', 'ms', 'Middle'),
            property('screen_ready', 'p75', 'ms', 'Slowest 25%'),
            property('screen_ready', 'p95', 'ms', 'Slowest 5%'),
          ],
          display: 'ActionsLineGraph',
          format: 'duration_ms',
        },
      ),
      trends(
        'ready-screens',
        {
          name: 'Slowest screens',
          says: 'Three in four openings are faster than this.',
          unit: 'time per opening',
        },
        {
          series: [property('screen_ready', 'p75', 'ms')],
          by: '$pathname',
          display: 'ActionsBarValue',
          format: 'duration_ms',
        },
      ),
      trends(
        'vitals',
        {
          name: 'Until the main content shows',
          says: 'LCP. Three in four are faster. First page of a visit only, and iPhones may send fewer.',
          unit: 'time per page load',
          size: 'number',
        },
        { series: [vital('LCP')], display: 'BoldNumber', format: 'duration_ms' },
      ),
      trends(
        'vitals-first',
        {
          name: 'First answer and first drawing',
          // Either may be sent with no member ID.
          says: 'TTFB and FCP. Three in four are faster. First page of a visit only.',
          unit: 'time per page load',
          population: 'mixed',
        },
        {
          series: ['TTFB', 'FCP'].map(vital),
          display: 'ActionsBarValue',
          format: 'duration_ms',
        },
      ),
      trends(
        'layout-shift',
        {
          name: 'Does the page jump?',
          says: 'CLS, a score and not a time. 0 is a page that never jumped. A phone that cannot measure it sends nothing, so no score is not a 0. First page of a visit only.',
          unit: 'score per page load',
          size: 'number',
        },
        { series: [vital('CLS')], display: 'BoldNumber' },
      ),
    ],
  },
];

/** Opened a screen, as an approved tester. */
const opened = (days: number, more: Record<string, unknown> = {}) => ({
  type: 'behavioral',
  key: '$pageview',
  event_type: 'events',
  value: 'performed_event',
  time_value: days,
  time_interval: 'day',
  negation: false,
  event_filters: populations.testers.filters,
  ...more,
});
const cohort = (name: string, description: string, ...values: Record<string, unknown>[]) => ({
  name,
  description: `${description} ${populations.testers.who}.`,
  is_static: false,
  filters: { properties: { type: 'OR', values: [{ type: 'AND', values }] } },
});
/**
 * PostHog counts whole days and includes both ends: 7 is today and the 7 days
 * before. An earlier stretch therefore ends on day 8, or day 7 is in both.
 */
const before = (days: number, more: Record<string, unknown> = {}) =>
  opened(days, { explicit_datetime: `-${days}d`, explicit_datetime_to: '-8d', ...more });
/**
 * Members only: visits before signing in have no person to put in a group.
 * "Very active" is a chart (VERY_ACTIVE) and not a group: PostHog ignores
 * event_filters on performed_event_regularly, so days before being approved
 * would count, and it refuses a group that keeps itself current from SQL.
 */
export const cohorts = {
  fresh: cohort(
    'Trial: new testers',
    'Opened a screen today or in the 7 days before, and not in the year before those. Not when they joined the club.',
    opened(7),
    // Not performed_event_first_time: that takes the first visit of all, so
    // anyone who looked in before being approved would never be new.
    before(365, { negation: true }),
  ),
  active: cohort('Trial: active', 'Opened a screen today or in the 7 days before.', opened(7)),
  returning: cohort(
    'Trial: came back',
    'Opened a screen today or in the 7 days before, and also in the three weeks before those.',
    opened(7),
    before(28),
  ),
  inactive: cohort(
    'Trial: gone quiet',
    'Opened nothing today or in the 28 days before, but did in the 28 days before those. Not a cancelled membership. Empty for the first four weeks.',
    opened(56),
    opened(28, { negation: true }),
  ),
};

const alert = (name: string, watched: string, rest: Record<string, unknown>) => ({
  insight: `{{insight.${watched}.id}}`,
  name,
  subscribed_users: ['{{owner.user.id}}'],
  condition: { type: 'absolute_value' },
  // Made switched off: nothing is sent until the owner says so (byHand).
  enabled: false,
  ...rest,
});
/** Three of the five a free account has. */
export const alerts = [
  // Three days, so one quiet day or a weekend is not a fault.
  alert('Trial: nothing arriving for 3 days', 'received', {
    threshold: { configuration: { type: 'absolute', bounds: { lower: 1 } } },
    config: { type: 'HogQLAlertConfig', evaluation: 'last_row', column: 'received' },
    calculation_interval: 'daily',
  }),
  // The chart is 0 while there are too few visits to judge.
  alert('Trial: visits less than half of usual', 'visits-drop', {
    threshold: { configuration: { type: 'absolute', bounds: { upper: 50 } } },
    config: { type: 'HogQLAlertConfig', evaluation: 'last_row', column: 'drop_percent' },
    calculation_interval: 'daily',
  }),
  // The same floor as the club's own server alert.
  alert('Trial: more than 10 errors in an hour', 'errors-hourly', {
    threshold: { configuration: { type: 'absolute', bounds: { upper: 10 } } },
    config: { type: 'TrendsAlertConfig', series_index: 0, check_ongoing_interval: false },
    calculation_interval: 'hourly',
  }),
];

const survey = {
  name: 'Finding things in the app',
  description: 'Drawn by the app on the tests site only. No typed answers.',
  // The app draws it, so PostHog must not.
  type: 'api',
  schedule: 'once',
  questions: [
    {
      type: 'single_choice',
      question: 'Is it easy to find what you want in the app?',
      choices: ['Yes', 'No'],
      hasOpenChoice: false,
      shuffleOptions: false,
      optional: false,
    },
  ],
  responses_limit: 500,
};

/**
 * Only the tests gateway sends this property, with each question about a
 * flag (cloudflare/trial-gateway.ts), so nothing else in the project gets one.
 */
const onTests = [
  {
    properties: [{ key: 'env', type: 'person', operator: 'exact', value: ['tests'] }],
    rollout_percentage: 100,
  },
];
const tipFlag = {
  key: TIP_FLAG,
  name: 'Tests only. Shows "Back to top" at the end of Home.',
  active: true,
  filters: { groups: onTests },
  ensure_experience_continuity: false,
};

const exposure = [is('$feature_flag', LABEL_FLAG), ...populations.testers.filters];
const experiment = {
  name: 'Trial: words on the Events shortcut',
  description:
    'Tests only. We expect "Find something to do" to get more people to open Events from Home than "See upcoming events". Both go to the same place. A small group shows that this works, not which words win.',
  feature_flag_key: LABEL_FLAG,
  feature_flag: {
    filters: {
      multivariate: {
        variants: [
          { key: 'control', name: 'See upcoming events', rollout_percentage: 50 },
          { key: 'variant', name: 'Find something to do', rollout_percentage: 50 },
        ],
      },
      groups: onTests,
    },
    // The IDs before and after signing in are never linked.
    ensure_experience_continuity: false,
  },
  exposure_criteria: {
    // Named, because a new experiment may wait for $experiment_exposure, which
    // the gateway never sends.
    exposure_config: {
      kind: 'ExperimentEventExposureConfig',
      event: '$feature_flag_called',
      properties: exposure,
    },
    filterTestAccounts: false,
    multiple_variant_handling: 'exclude',
  },
};

/**
 * Use data views without a server screenshot. The signed-out renderer cannot
 * see member pages and must not capture personal details from public pages.
 * Only Home, Events and grouped events can have a masked replay background.
 */
const heatmaps = (
  [
    ['Home', '/home'],
    ['Events', '/events'],
    ['One event, all together', '/events/:id'],
    ['About, excluding member cards', '/about'],
    ['Privacy policy', '/privacy'],
    ['Terms', '/terms'],
    ['Organization pages, grouped', '/organizations'],
    ['Wheelie points guide', '/wheelie-points'],
    // Clicks on these parts alone (trialHeatmapParts), not the screens they are on.
    ['Peers, top controls only', '/peers/header'],
    ['Welcome, without an invitation', '/join/welcome'],
    ['Before you join', '/join/agree'],
  ] as const
).map(([name, path]) => ({
  name: `Trial: ${name}`,
  url: `${SITE}${path}`,
  type: 'recording',
  widths: [390, 1280, 1440],
}));

export interface Call {
  tool: string;
  input: Record<string, unknown>;
  /** What later calls name this one's ID. */
  as?: string;
  /** Not before this is true. */
  when?: string;
}

/** Boxes left to right, a new row when the next does not fit. */
export function layout(tiles: Size[]) {
  let x = 0;
  let y = 0;
  let row = 0;
  return tiles.map((size) => {
    const { w, h } = sizes[size];
    if (x + w > 12) {
      x = 0;
      y += row;
      row = 0;
    }
    const box = { x, y, w, h };
    x += w;
    row = Math.max(row, h);
    return box;
  });
}

const RECEIVING = 'An event from the released trial has arrived';
const APPROVED = 'An approved tester has seen the shortcut and pressed it';

export function calls(): Call[] {
  // Experiment creation accepts only empty targeting rules. Link a preconfigured
  // inactive flag so the tests restriction is in place before launch.
  const { feature_flag, ...draft } = experiment;
  const [summary] = dashboards;
  const read = summary?.insights.filter((i) => !i.check) ?? [];
  return [
    { tool: 'survey-create', as: 'survey', input: survey },
    { tool: 'create-feature-flag', input: tipFlag },
    {
      tool: 'create-feature-flag',
      input: { key: LABEL_FLAG, name: draft.name, active: false, ...feature_flag },
    },
    { tool: 'experiment-create', as: 'experiment', input: draft },
    ...Object.entries(cohorts).map(([key, input]) => ({
      tool: 'cohorts-create',
      as: `cohort.${key}`,
      input,
    })),
    ...dashboards.flatMap(({ key, name, description, note, insights }): Call[] => {
      const id = `{{dashboard.${key}.id}}`;
      // The checks sit in a shut band of their own, laid out after the rest.
      const shown = [...insights.filter((i) => !i.check), 'note' as const];
      const boxes = layout(shown.map((i) => (i === 'note' ? 'wide' : i.size)));
      const last = boxes.at(-1);
      if (last) last.h = 3;
      const below = last ? last.y + last.h : 0;
      const checks = insights.filter((i) => i.check);
      const checkBoxes = layout(checks.map((i) => i.size)).map((b) => ({ ...b, y: b.y + below }));
      const tile = (i: Insight, sm: (typeof boxes)[number] | undefined) => ({
        id: `{{tile.${i.key}.id}}`,
        layouts: { sm },
        show_description: true,
        group_key: i.check ? 'check' : null,
      });
      return [
        {
          tool: 'dashboard-create',
          as: `dashboard.${key}`,
          input: { name, description, pinned: key === 'overview' },
        },
        ...insights.map((i) => ({
          tool: 'insight-create',
          as: `insight.${i.key}`,
          input: { name: i.name, description: i.description, query: i.query, dashboards: [id] },
        })),
        {
          tool: 'dashboard-create-tile',
          as: `tile.${key}-note`,
          input: { id, type: 'text', body: `**What these numbers leave out**\n\n${note}` },
        },
        // Reads back the tile IDs.
        { tool: 'dashboard-get', input: { id } },
        {
          tool: 'dashboard-update',
          input: {
            id,
            ...(checks.length
              ? {
                  groups: {
                    check: { title: 'QA only: checks, not counts of testers', collapsed: true },
                  },
                }
              : {}),
            tiles: [
              ...shown.map((i, n) =>
                i === 'note'
                  ? { id: `{{tile.${key}-note.id}}`, layouts: { sm: boxes[n] } }
                  : tile(i, boxes[n]),
              ),
              ...checks.map((i, n) => tile(i, checkBoxes[n])),
            ],
          },
        },
      ];
    }),
    ...heatmaps.map((input) => ({ tool: 'heatmaps-saved-create', input })),
    { tool: 'survey-launch', input: { id: '{{survey.id}}' }, when: RECEIVING },
    { tool: 'experiment-launch', input: { id: '{{experiment.id}}' }, when: RECEIVING },
    ...alerts.map((input) => ({ tool: 'alert-create', input, when: RECEIVING })),
    {
      tool: 'subscriptions-create',
      when: RECEIVING,
      input: {
        title: 'Trial: weekly overview',
        dashboard: '{{dashboard.overview.id}}',
        dashboard_export_insights: read.map((i) => `{{insight.${i.key}.id}}`),
        target_type: 'email',
        // The account's own address, and nobody else's.
        target_value: '{{owner.email}}',
        frequency: 'weekly',
        interval: 1,
        byweekday: ['monday'],
        start_date: '2027-01-04T16:00:00Z',
        summary_enabled: false,
        enabled: false,
        send_test_now: false,
      },
    },
  ];
}

/** What the connected tools cannot do. */
export const byHand = [
  {
    where: 'Alerts, and Subscriptions › Trial: weekly overview',
    when: 'The owner has said to start sending',
    set: 'Switch each on. They are made switched off and send nothing before that.',
  },
  {
    where: 'Experiment › Primary metric',
    when: APPROVED,
    set: {
      kind: 'ExperimentMetric',
      metric_type: 'funnel',
      goal: 'increase',
      name: 'Opened Events from the shortcut',
      series: [
        {
          kind: 'EventsNode',
          event: 'events_shortcut_opened',
          properties: populations.testers.filters,
        },
      ],
      conversion_window: 1,
      conversion_window_unit: 'day',
    },
  },
  {
    where: 'Heatmaps › Home, Events and grouped event details',
    when: 'A masked recording of that screen exists',
    set: 'Choose that recording as the background. Look at phone widths (under 704) and desktop (1024 and up) apart. The points include our own test visits, and cannot be told apart from testers there.',
  },
];

if (import.meta.main) console.log(JSON.stringify({ calls: calls(), byHand }, null, 2));
