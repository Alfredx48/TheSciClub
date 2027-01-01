// Accept only the closed JSON shapes shared with the trial client. The
// transport enforces byte limits before parsing. No caller-defined fields.
import {
  replayLabels,
  TRIAL_MAX_BATCH_EVENTS,
  TRIAL_NO_DEPTH_SCREEN,
  TRIAL_SESSION_MAX_MS,
  type TrialBatch,
  type TrialContext,
  type TrialReplay,
  trialActions,
  trialContextActions,
  trialControls,
  trialErrorCodes,
  trialHeatmapParts,
  trialHeatmapScreens,
  trialReplayScreens,
  trialScreens,
  trialTrackedScreens,
} from '../src/lib/trial-contract.ts';

type Fields = Record<string, unknown>;
type Check = (value: unknown) => boolean;
function object(v: unknown): v is Fields {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Object.prototype
  );
}
function exact(v: unknown, shape: Record<string, Check>): boolean {
  return (
    object(v) &&
    Object.keys(v).length === Object.keys(shape).length &&
    Object.entries(shape).every(([key, check]) => Object.hasOwn(v, key) && check(v[key]))
  );
}
function oneOf(choices: readonly string[]): Check {
  return (v) => typeof v === 'string' && choices.includes(v);
}
function matches(pattern: RegExp): Check {
  return (v) => typeof v === 'string' && pattern.test(v);
}
function integer(max: number, min = 0): Check {
  return (v) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}
function list(max: number, check: Check): Check {
  return (v) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(check);
}
const v4 = matches(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const v7 = matches(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const member = matches(/^m_[0-9a-f]{64}$/);
const release = matches(/^20\d\d-\d\d-\d\dT\d\d:\d\d$/);
const version = matches(/^\d{1,3}(?:\.\d{1,3}){1,3} \(\d{1,9}\)$/);
const context: Record<keyof TrialContext, Check> = {
  distinct_id: (v) => v4(v) || member(v),
  session_id: v7,
  platform: oneOf(['web', 'pwa', 'ios_native', 'android_native']),
  device: oneOf(['phone', 'tablet', 'desktop']),
  viewport_band: oneOf(['xs', 'sm', 'md', 'lg']),
  release: (v) => v === null || release(v),
  app_version: (v) => v === null || version(v),
};
function uuidTime(id: unknown): number {
  return typeof id === 'string' ? Number.parseInt(id.slice(0, 13).replace('-', ''), 16) : NaN;
}
function withinSession(id: unknown, at: number): boolean {
  const elapsed = at - uuidTime(id);
  return elapsed >= 0 && elapsed < TRIAL_SESSION_MAX_MS;
}
export function validTrialContext(v: unknown, now: number): v is TrialContext {
  if (!object(v) || !exact(v, context)) return false;
  const age = now - uuidTime(v.session_id);
  return age >= -60_000 && age < TRIAL_SESSION_MAX_MS;
}

const size = integer(16384, 1);
const position = integer(1_000_000);
const duration = integer(TRIAL_SESSION_MAX_MS);
const tracked = oneOf(trialTrackedScreens);
const heatmapped = oneOf(trialHeatmapScreens);
const heatmapPart = oneOf(Object.values(trialHeatmapParts).flat());
const replayed = oneOf(trialReplayScreens);
const action = oneOf(trialActions);
const sourceFrame = matches(/^assets\/[a-zA-Z0-9_-]{1,96}\.js:[1-9]\d{0,6}:\d{1,8}$/);
function point(v: unknown): boolean {
  return exact(v, {
    x: position,
    y: position,
    type: oneOf(['click', 'mousemove', 'rageclick', 'deadclick']),
    target_fixed: (x) => typeof x === 'boolean',
  });
}
// A part of Peers or joining: clicks alone, never where a mouse went.
function clicked(v: unknown): boolean {
  return point(v) && object(v) && v.type !== 'mousemove';
}
function properties(event: unknown, p: unknown, screen: unknown): boolean {
  switch (event) {
    case '$pageview':
      return exact(p, {
        referrer_class: oneOf(['direct', 'search', 'social', 'internal', 'other']),
        prev_screen: (v) => v === null || tracked(v),
      });
    case '$pageleave': {
      const leave = { pageview_id: v7, visible_ms: duration, scroll_depth_pct: integer(100) };
      return (
        (screen === TRIAL_NO_DEPTH_SCREEN && exact(p, { pageview_id: v7, visible_ms: duration })) ||
        exact(p, leave) ||
        exact(p, { ...leave, max_content_px: position }) ||
        exact(p, {
          ...leave,
          max_content_px: position,
          max_scroll_px: position,
          viewport_width: size,
          viewport_height: size,
        })
      );
    }
    case '$autocapture':
      return exact(p, { control_id: oneOf(trialControls) });
    case '$$heatmap':
      return exact(p, {
        points: list(500, heatmapPart(screen) ? clicked : point),
        width: size,
        height: size,
      });
    case 'screen_ready':
      return exact(p, { ms: duration });
    case '$web_vitals':
      return exact(p, {
        metric: oneOf(['FCP', 'LCP', 'CLS', 'INP', 'TTFB']),
        value: (v) => typeof v === 'number' && v >= 0 && v <= TRIAL_SESSION_MAX_MS,
      });
    case '$feature_flag_called':
      return exact(p, { variant: oneOf(['control', 'variant']) });
    case 'trial_survey':
      return exact(p, { answer: oneOf(['shown', 'yes', 'no', 'dismissed']) });
    case '$exception': {
      const code = oneOf(trialErrorCodes);
      return exact(p, { code }) || exact(p, { code, frame: sourceFrame });
    }
    default:
      return action(event) && exact(p, {});
  }
}
function validEvent(v: unknown, now: number): v is TrialBatch['events'][number] {
  if (!object(v) || typeof v.occurred_at !== 'string') return false;
  const at = Date.parse(v.occurred_at);
  if (
    !Number.isFinite(at) ||
    at > now + 60_000 ||
    at < now - TRIAL_SESSION_MAX_MS ||
    new Date(at).toISOString() !== v.occurred_at ||
    !withinSession(v.session_id, at)
  )
    return false;
  if (action(v.event) && !oneOf(trialContextActions)(v.event) && v.screen !== '/other')
    return false;
  const screen = action(v.event)
    ? oneOf(trialScreens)
    : v.event === '$$heatmap'
      ? (s: unknown) => heatmapped(s) || heatmapPart(s)
      : tracked;
  return exact(v, {
    ...context,
    screen,
    event: (e) => typeof e === 'string',
    event_id: v7,
    occurred_at: (t) => t === v.occurred_at,
    properties: (p) => properties(v.event, p, v.screen),
  });
}
export function validTrialBatch(v: unknown, now: number): v is TrialBatch {
  const ids = new Set<string>();
  let previous: TrialBatch['events'][number] | undefined;
  function accept(value: unknown): boolean {
    if (!validEvent(value, now) || ids.has(value.event_id)) return false;
    if (
      previous &&
      (value.occurred_at < previous.occurred_at ||
        value.distinct_id !== previous.distinct_id ||
        value.session_id !== previous.session_id)
    )
      return false;
    ids.add(value.event_id);
    previous = value;
    return true;
  }
  return exact(v, { events: list(TRIAL_MAX_BATCH_EVENTS, accept) });
}

const validLabel = oneOf(Object.keys(replayLabels));
function block(v: unknown): boolean {
  return exact(v, {
    ...(object(v) && Object.hasOwn(v, 'label') ? { label: validLabel } : {}),
    id: integer(1_000_000, 1),
    kind: oneOf(['text', 'image', 'control', 'panel']),
    x: integer(1_000_000, -1_000_000),
    y: integer(1_000_000, -1_000_000),
    width: position,
    height: position,
  });
}
function frameData(type: unknown, data: unknown): boolean {
  switch (type) {
    case 4:
      return exact(data, { width: size, height: size });
    case 2:
      return exact(data, {
        blocks: list(1500, block),
        scrollY: position,
        documentHeight: position,
      });
    case 3:
      return exact(data, {
        source: oneOf(['move', 'click', 'scroll', 'tap']),
        x: position,
        y: position,
      });
    default:
      return false;
  }
}
export function validTrialReplay(v: unknown, now: number): v is TrialReplay {
  if (!object(v)) return false;
  const session = v.session_id;
  let last = now - TRIAL_SESSION_MAX_MS;
  function frame(f: unknown): boolean {
    if (
      !object(f) ||
      typeof f.timestamp !== 'number' ||
      !Number.isSafeInteger(f.timestamp) ||
      f.timestamp < last ||
      f.timestamp > now + 60_000 ||
      !withinSession(session, f.timestamp)
    )
      return false;
    last = f.timestamp;
    return exact(f, {
      timestamp: (t) => t === last,
      type: (t) => t === f.type,
      data: (d) => frameData(f.type, d),
    });
  }
  return exact(v, {
    ...context,
    screen: replayed,
    window_id: (id) => v4(id) || v7(id),
    frames: list(2000, frame),
  });
}
