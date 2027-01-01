// The test analytics boundary. Only fixed categories cross it, never UI copy,
// form values, actual resource paths or account identifiers.
export const trialActions = [
  'login_opened',
  'login_started',
  'login_completed',
  'login_failed',
  'signup_opened',
  'join_started',
  'join_verified',
  'join_completed',
  'onboarding_started',
  'onboarding_completed',
  'post_opened',
  'post_published',
  'post_failed',
  'reaction_added',
  'event_opened',
  'rsvp_started',
  'rsvp_confirmed',
  'rsvp_failed',
  'event_created',
  'events_shortcut_opened',
  'chat_opened',
  'message_started',
  'message_sent',
  'message_failed',
  'peer_opened',
  'introduction_requested',
  'invite_shared',
  'notification_opened',
  'search_submitted',
  'search_empty',
  'profile_opened',
  'profile_saved',
  'profile_save_failed',
  'post_started',
  'rsvp_cancelled',
  'invite_created',
  'invite_accepted',
  'notification_preferences_saved',
  'search_result_opened',
  'onboarding_step_completed',
] as const;
export type TrialAction = (typeof trialActions)[number];
// Masked replay and heatmaps have separate lists, so a screen added for
// heatmaps never starts being recorded.
export const originalReplayScreens = ['/home', '/events', '/events/:id'] as const;
export const trialReplayScreens = [...originalReplayScreens, '/organizations'] as const;
export type TrialReplayScreen = (typeof trialReplayScreens)[number];
// Screens that read the same for everybody, or list events and organizations.
// Never /peers (its filters and map are about injury and place), /me (health
// details, account and privacy switches) or /notifications (private rows):
// there, where somebody pressed says something about them. A few fixed parts of
// Peers and joining are in trialHeatmapParts instead.
export const trialHeatmapScreens = [
  ...originalReplayScreens,
  '/about',
  '/terms',
  '/privacy',
  '/organizations',
  '/wheelie-points',
] as const;
export type TrialHeatmapScreen = (typeof trialHeatmapScreens)[number];
/**
 * Parts of a screen that must never have a heatmap as a whole, by the address
 * they are on. Only clicks, only inside an element that says so itself
 * (`data-trial-map`), and never replayed. Everything else on these addresses,
 * a member's card or a question about an injury, sends nothing.
 */
export const trialHeatmapParts = {
  '/peers': ['/peers/header'],
  '/join': ['/join/welcome', '/join/agree'],
} as const;
export type TrialHeatmapPart = (typeof trialHeatmapParts)[keyof typeof trialHeatmapParts][number];
export type TrialHeatmapArea = TrialHeatmapScreen | TrialHeatmapPart;
/** Its list's length says who somebody is shown, so how far it was read is not sent. */
export const TRIAL_NO_DEPTH_SCREEN = '/peers';
export const trialTrackedScreens = [
  ...trialHeatmapScreens,
  '/peers',
  '/notifications',
  '/me',
] as const;
export type TrialTrackedScreen = (typeof trialTrackedScreens)[number];
export const trialScreens = [...trialTrackedScreens, '/other'] as const;
export type TrialScreen = (typeof trialScreens)[number];
// New actions default to no page context. Only public navigation actions
// may carry the broad screen on which they happened.
export const trialContextActions = [
  'event_opened',
  'events_shortcut_opened',
  'post_opened',
] as const satisfies readonly TrialAction[];
export function trialActionScreen(action: TrialAction, screen: TrialScreen): TrialScreen {
  return trialContextActions.some((allowed) => allowed === action) ? screen : '/other';
}
export const trialControls = [
  'home',
  'events',
  'event_detail',
  'peers',
  'notifications',
  'me',
  'next',
  'previous',
  'back',
  'menu',
  'search',
  'filter',
  'calendar',
  'map',
  'rsvp',
  'share',
  'save',
  'cancel',
  'close',
  'open_post',
  'new_post',
  'react',
  'events_shortcut',
] as const;
export const trialErrorCodes = [
  'render',
  'unhandled',
  'rejection',
  'network',
  'timeout',
  'action_failed',
  'resource',
] as const;
export type TrialErrorCode = (typeof trialErrorCodes)[number];
export type TrialVariant = 'control' | 'variant';
export type TrialSurvey = 'shown' | 'yes' | 'no' | 'dismissed';
export interface TrialTools {
  flag: boolean;
  variant: TrialVariant | null;
  survey: boolean;
}
export interface TrialFlags extends TrialTools {
  kill_switch: boolean;
  replay_allowed: boolean;
}
export interface TrialContext {
  distinct_id: string;
  session_id: string;
  platform: 'web' | 'pwa' | 'ios_native' | 'android_native';
  device: 'phone' | 'tablet' | 'desktop';
  viewport_band: 'xs' | 'sm' | 'md' | 'lg';
  release: string | null;
  app_version: string | null;
}
export interface TrialPoint {
  x: number;
  y: number;
  type: 'click' | 'rageclick' | 'deadclick' | 'mousemove';
  target_fixed: boolean;
}
interface TrialProperties {
  $pageview: {
    referrer_class: 'direct' | 'search' | 'social' | 'internal' | 'other';
    prev_screen: TrialTrackedScreen | null;
  };
  $pageleave: {
    pageview_id: string;
    max_content_px?: number;
    max_scroll_px?: number;
    viewport_width?: number;
    viewport_height?: number;
    visible_ms: number;
    /** Always there but on TRIAL_NO_DEPTH_SCREEN, which has no depth of any kind. */
    scroll_depth_pct?: number;
  };
  $autocapture: { control_id: (typeof trialControls)[number] };
  $$heatmap: { points: TrialPoint[]; width: number; height: number };
  screen_ready: { ms: number };
  $web_vitals: { metric: 'FCP' | 'LCP' | 'CLS' | 'INP' | 'TTFB'; value: number };
  $feature_flag_called: { variant: TrialVariant };
  trial_survey: { answer: TrialSurvey };
  $exception: { code: TrialErrorCode; frame?: string };
}
export type TrialEvent = TrialContext & {
  event_id: string;
  occurred_at: string;
} & (
    | { event: TrialAction; screen: TrialScreen; properties: Record<string, never> }
    | {
        [K in keyof TrialProperties]: {
          event: K;
          screen: K extends '$$heatmap' ? TrialHeatmapArea : TrialTrackedScreen;
          properties: TrialProperties[K];
        };
      }[keyof TrialProperties]
  );
export interface TrialBatch {
  events: TrialEvent[];
}
// Update when the scope of the optional test-site analytics notice changes.
export const TRIAL_DISCLOSURE = '2026-12-31';

export const TRIAL_MAX_BATCH_EVENTS = 25;
export const TRIAL_MAX_BATCH_BYTES = 32 * 1024;
export const TRIAL_MAX_REPLAY_BYTES = 96 * 1024;
export const TRIAL_SESSION_IDLE_MS = 30 * 60_000;
export const TRIAL_SESSION_MAX_MS = 24 * 60 * 60_000;
export const TRIAL_MAX_RETRIES = 1;
export interface TrialIdentity {
  proof: string;
  id: `m_${string}`;
}

// Only the gateway supplies the words. No member content or DOM text crosses this boundary.
export const replayLabels = {
  home: 'Home',
  events: 'Events',
  peers: 'Peers',
  notifications: 'Alerts',
  me: 'Me',
  event_detail: 'Event',
  open_post: 'Post',
  new_post: 'New post',
  reply: 'Reply',
  react: 'React',
  events_shortcut: 'Events',
  back: 'Back',
  filter: 'Filter',
  search: 'Search',
  share: 'Share',
  rsvp: 'RSVP',
  map: 'Map',
  calendar: 'Calendar',
  next: 'Next',
  previous: 'Previous',
  menu: 'Menu',
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  organization: 'Organization',
  'org-about-heading': 'About',
  'org-upcoming-heading': 'Upcoming events',
  'org-past-heading': 'Past events',
  'org-locations-heading': 'Locations',
} as const;
export type ReplayLabel = keyof typeof replayLabels;
// Send layout geometry and optional fixed label codes. The gateway builds masked replay nodes from
// these rectangles, never from the original DOM, CSS, attributes or URLs.
export interface TrialBlock {
  label?: ReplayLabel;
  id: number;
  kind: 'text' | 'image' | 'control' | 'panel';
  x: number;
  y: number;
  width: number;
  height: number;
}
export type TrialReplayFrame = { timestamp: number } & (
  | { type: 4; data: { width: number; height: number } }
  | { type: 2; data: { blocks: TrialBlock[]; scrollY: number; documentHeight: number } }
  | { type: 3; data: { source: 'move' | 'click' | 'scroll' | 'tap'; x: number; y: number } }
);
export interface TrialReplay extends TrialContext {
  screen: TrialReplayScreen;
  window_id: string;
  frames: TrialReplayFrame[];
}
