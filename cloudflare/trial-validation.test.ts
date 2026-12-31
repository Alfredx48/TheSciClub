import { expect, it } from 'vitest';
import {
  TRIAL_MAX_BATCH_EVENTS,
  TRIAL_SESSION_MAX_MS,
  trialActionScreen,
  trialActions,
  trialTrackedScreens,
} from '../src/lib/trial-contract.ts';
import { captureEvent } from './trial-capture';
import { validTrialBatch, validTrialContext, validTrialReplay } from './trial-validation.ts';

const now = Date.UTC(2026, 11, 29);
const start = now.toString(16).padStart(12, '0');
const context = {
  distinct_id: '11111111-1111-4111-8111-111111111111',
  session_id: `${start.slice(0, 8)}-${start.slice(8)}-7111-8111-111111111111`,
  platform: 'web',
  device: 'phone',
  viewport_band: 'sm',
  release: null,
  app_version: null,
};
const event = {
  ...context,
  event_id: context.session_id,
  occurred_at: new Date(now).toISOString(),
  event: 'message_sent',
  screen: '/other',
  properties: {},
};
const view = {
  ...event,
  event_id: `${context.session_id.slice(0, -1)}2`,
  event: '$pageview',
  screen: '/home',
  properties: { referrer_class: 'direct', prev_screen: null },
};
const points = {
  ...event,
  event_id: `${context.session_id.slice(0, -1)}3`,
  event: '$$heatmap',
  screen: '/events/:id',
  properties: {
    width: 390,
    height: 844,
    points: [{ x: 12, y: 31, target_fixed: false, type: 'click' }],
  },
};
const frame = {
  type: 2,
  timestamp: now,
  data: {
    scrollY: 0,
    documentHeight: 850,
    blocks: [{ id: 1, kind: 'text', x: 0, y: 1, width: 100, height: 12 }],
  },
};
const replay = { ...context, screen: '/events', window_id: context.distinct_id, frames: [frame] };
it('allows fixed actions without carrying chat, profile or search content', () => {
  for (const action of trialActions)
    expect(validTrialBatch({ events: [{ ...event, event: action }] }, now)).toBe(true);
  // Independent policy expectation so a change to the shared allowlist
  // cannot silently associate a private workflow with a screen.
  const navigation = new Set(['event_opened', 'post_opened', 'events_shortcut_opened']);
  for (const action of trialActions) {
    for (const screen of trialTrackedScreens) {
      const allowed = navigation.has(action);
      const batch = { events: [{ ...event, event: action, screen }] };
      expect(trialActionScreen(action, screen)).toBe(allowed ? screen : '/other');
      expect(validTrialBatch(batch, now), `${action} on ${screen}`).toBe(allowed);
    }
  }
  for (const bad of [
    { ...event, properties: { text: 'private' } },
    { ...event, screen: '/chat/t/private' },
    { ...event, member: 'private' },
    { ...view, screen: '/other' },
    { ...view, properties: { ...view.properties, prev_screen: '/other' } },
    { ...view, distinct_id: 'private' },
    { ...view, release: 'private' },
    {
      ...event,
      event: '$exception',
      screen: '/home',
      properties: { code: 'network', frame: 'https://private/link' },
    },
  ]) {
    expect(validTrialBatch({ events: [bad] }, now)).toBe(false);
  }
});
it('accepts only bounded coordinate samples on approved heatmap screens', () => {
  expect(validTrialBatch({ events: [view, points] }, now)).toBe(true);
  for (const screen of ['/about', '/terms', '/privacy', '/organizations', '/wheelie-points']) {
    expect(validTrialBatch({ events: [{ ...points, screen }] }, now), screen).toBe(true);
    // Heatmaps only: a replay of the same screen is refused.
    expect(validTrialReplay({ ...replay, screen }, now), screen).toBe(false);
  }
  // Marked parts of Peers and joining: clicks alone, no visit and no replay.
  const [press] = points.properties.points;
  for (const screen of ['/peers/header', '/join/welcome', '/join/agree']) {
    const moved = { ...points.properties, points: [press, { ...press, type: 'mousemove' }] };
    expect(validTrialBatch({ events: [{ ...points, screen }] }, now), screen).toBe(true);
    expect(validTrialBatch({ events: [{ ...points, screen, properties: moved }] }, now)).toBe(
      false,
    );
    expect(validTrialBatch({ events: [{ ...view, screen }] }, now), screen).toBe(false);
    expect(validTrialBatch({ events: [{ ...event, screen }] }, now), screen).toBe(false);
    expect(validTrialReplay({ ...replay, screen }, now), screen).toBe(false);
  }
  for (const bad of [
    { ...points, screen: '/peers' },
    { ...points, screen: '/join' },
    { ...points, screen: '/join/injury' },
    { ...points, screen: '/me' },
    { ...points, screen: '/notifications' },
    { ...points, screen: '/other' },
    { ...points, screen: '/chat' },
    {
      ...points,
      properties: {
        ...points.properties,
        points: [{ ...points.properties.points[0], title: 'private' }],
      },
    },
  ]) {
    expect(validTrialBatch({ events: [bad] }, now)).toBe(false);
  }
});
it('rejects unmasked, plugin and out of order frames and private screens', () => {
  expect(validTrialReplay(replay, now)).toBe(true);
  for (const bad of [
    { ...replay, screen: '/chat' },
    { ...replay, frames: [{ ...frame, type: 6, data: { plugin: 'network' } }] },
    {
      ...replay,
      frames: [
        {
          ...frame,
          data: { ...frame.data, blocks: [{ ...frame.data.blocks[0], text: 'private' }] },
        },
      ],
    },
    { ...replay, frames: [{ ...frame, timestamp: now + 1 }, frame] },
    {
      ...replay,
      frames: [
        { ...frame, type: 4, data: { width: 390, height: 844, href: 'https://private/link' } },
      ],
    },
  ]) {
    expect(validTrialReplay(bad, now)).toBe(false);
  }
});
it('requires valid session boundaries and rejects excess batch size', () => {
  expect(validTrialContext(context, now)).toBe(true);
  expect(validTrialContext({ ...context, session_id: context.distinct_id }, now)).toBe(false);
  expect(validTrialContext(context, now - 60_000)).toBe(true);
  expect(validTrialContext(context, now - 60_001)).toBe(false);
  expect(validTrialContext(context, now + TRIAL_SESSION_MAX_MS)).toBe(false);
  expect(
    validTrialBatch(
      { events: Array.from({ length: TRIAL_MAX_BATCH_EVENTS + 1 }, () => event) },
      now,
    ),
  ).toBe(false);
});

it('rejects duplicates, reversed event order and mixed identities or sessions', () => {
  const later = { ...view, occurred_at: new Date(now + 500).toISOString() };
  expect(validTrialBatch({ events: [event, later] }, now)).toBe(true);
  for (const events of [
    [event, event],
    [later, event],
    [event, { ...view, distinct_id: `${context.distinct_id.slice(0, -1)}2` }],
    [event, { ...view, session_id: `${context.session_id.slice(0, -1)}2` }],
  ]) {
    expect(validTrialBatch({ events }, now)).toBe(false);
  }
});
it('accepts categorical login and signup steps without recording the login page', () => {
  for (const name of [
    'login_opened',
    'login_started',
    'login_completed',
    'login_failed',
    'signup_opened',
    'join_started',
  ]) {
    const stage = { ...event, event: name };
    expect(validTrialBatch({ events: [stage] }, now)).toBe(true);
    expect(validTrialBatch({ events: [{ ...stage, properties: { code: 'private' } }] }, now)).toBe(
      false,
    );
  }
  for (const screen of ['/join', '/app-sign-in', '/auth/confirm', '/request-invite']) {
    expect(validTrialBatch({ events: [{ ...view, screen }] }, now)).toBe(false);
    expect(validTrialReplay({ ...replay, screen }, now)).toBe(false);
  }
});

it('groups heatmap points under a canonical screen and links scroll depth to the same view', () => {
  const leave = {
    ...view,
    event_id: `${context.session_id.slice(0, -1)}4`,
    event: '$pageleave',
    properties: {
      pageview_id: view.event_id,
      visible_ms: 1234,
      scroll_depth_pct: 75,
      max_content_px: 600,
    },
  };
  const batch: unknown = { events: [view, points, leave, event] };
  if (!validTrialBatch(batch, now)) throw new Error('Expected a valid batch');
  const [opened, heatmap, left, message] = batch.events.map((e) =>
    captureEvent(e, { scripts: new Set(), qa: true }),
  );
  expect(heatmap?.properties.$heatmap_data).toEqual({
    'https://tests.thesciclub.com/events/:id': points.properties.points,
  });
  expect(left?.properties.$prev_pageview_id).toBe(opened?.properties.$pageview_id);
  expect(left?.properties.$prev_pageview_max_content_percentage).toBe(0.75);
  expect(message?.properties).not.toHaveProperty('$current_url');
  expect(message?.properties).not.toHaveProperty('$pathname');
  expect(message?.properties.qa).toBe(true);
});

it('passes on no depth for Peers, from a page of before or after the rule', () => {
  const plain = { pageview_id: view.event_id, visible_ms: 1234 };
  const old = {
    ...plain,
    scroll_depth_pct: 75,
    max_content_px: 600,
    max_scroll_px: 100,
    viewport_width: 390,
    viewport_height: 844,
  };
  const leave = { ...view, screen: '/peers', event: '$pageleave' };
  for (const properties of [plain, old]) {
    const batch: unknown = { events: [{ ...leave, properties }] };
    if (!validTrialBatch(batch, now) || !batch.events[0]) throw new Error('Expected a valid batch');
    const sent = captureEvent(batch.events[0], { scripts: new Set(), qa: true })?.properties ?? {};
    expect(sent.visible_ms).toBe(1234);
    expect(Object.keys(sent).filter((k) => /scroll|content|viewport_(w|h)/.test(k))).toEqual([]);
  }
  expect(validTrialBatch({ events: [{ ...leave, screen: '/home', properties: plain }] }, now)).toBe(
    false,
  );
});

it('sends parseable JS frames only for deployed files and complete scroll geometry', () => {
  const settings = { scripts: new Set(['assets/main-a.js']), qa: true };
  const error = {
    ...view,
    event: '$exception',
    properties: { code: 'render', frame: 'assets/main-a.js:13:9' },
  };
  const metrics = {
    pageview_id: view.event_id,
    visible_ms: 38,
    scroll_depth_pct: 67,
    max_content_px: 1350,
    max_scroll_px: 520,
    viewport_width: 390,
    viewport_height: 844,
  };
  const leave = { ...view, event: '$pageleave', properties: metrics };
  function convert(input: unknown) {
    const batch = { events: [input] };
    if (!validTrialBatch(batch, now) || !batch.events[0]) throw new Error('invalid fixture');
    return captureEvent(batch.events[0], settings)?.properties;
  }
  expect(convert(error)?.$exception_list).toMatchObject([
    {
      stacktrace: {
        frames: [
          {
            platform: 'web:javascript',
            function: '?',
            filename: 'assets/main-a.js',
            lineno: 13,
            colno: 9,
            in_app: true,
          },
        ],
      },
    },
  ]);
  expect(
    JSON.stringify(
      convert({ ...error, properties: { code: 'render', frame: 'assets/unlisted.js:1:2' } }),
    ),
  ).not.toContain('unlisted');
  expect(convert(leave)).toMatchObject({
    $prev_pageview_max_scroll: 520,
    $viewport_width: 390,
    $viewport_height: 844,
  });
  for (const bad of [
    { viewport_width: 0 },
    { viewport_height: undefined },
    { max_scroll_px: -1 },
    { max_scroll_px: 0.5 },
    { viewport_height: 16385 },
  ]) {
    expect(
      validTrialBatch({ events: [{ ...leave, properties: { ...metrics, ...bad } }] }, now),
    ).toBe(false);
  }
});
