import { LIVE_ANALYTICS } from '@/lib/posthog';
import {
  originalReplayScreens,
  type TrialHeatmapPart,
  type TrialHeatmapScreen,
  type TrialReplayScreen,
  type TrialScreen,
  type TrialTrackedScreen,
  trialHeatmapParts,
  trialHeatmapScreens,
  trialReplayScreens,
  trialTrackedScreens,
} from '@/lib/trial-contract';

const TRACKED_SET: ReadonlySet<string> = new Set(trialTrackedScreens);
const HEATMAP_SET: ReadonlySet<string> = new Set(trialHeatmapScreens);
const REPLAY_SET: ReadonlySet<string> = new Set(
  LIVE_ANALYTICS ? originalReplayScreens : trialReplayScreens,
);
const SOURCE_FRAME_RE = /^assets\/[a-zA-Z0-9_-]{1,96}\.js:[1-9]\d{0,6}:\d{1,8}$/;

/**
 * Map a raw pathname to the closed TrialScreen allowlist.
 *
 * Sensitive routes (auth, join, chat, profile forms, peer details, admin,
 * invites, guest lists, check-ins, strikes, anonymous, QR, unsubscribe links)
 * ALWAYS map to '/other', where no automatic events, heatmaps, or replay run.
 */
export function classifyTrialScreen(pathname: string): TrialScreen {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/home') return '/home';
  if (clean === '/events') return '/events';
  if (clean === '/peers') return '/peers';
  if (clean === '/notifications') return '/notifications';
  if (clean === '/me') return '/me';
  if (clean === '/about') return '/about';
  if (clean === '/terms') return '/terms';
  if (clean === '/privacy') return '/privacy';
  if (clean === '/wheelie-points') return '/wheelie-points';

  // Grouped event details: /events/:id or /e/:id, excluding sensitive subviews
  // (/new, /invites, /edit, /guests, /dates, /check-in, /check-ins, /review, /register).
  const eventMatch = /^\/(?:events|e)\/([^/]+)$/.exec(clean);
  if (eventMatch) {
    const segment = eventMatch[1] ?? '';
    if (segment !== 'new' && segment !== 'invites' && segment !== 'organizations') {
      return '/events/:id';
    }
  }

  // Organization detail page (/events/organizations/:id), excluding /edit, /review, /manage.
  if (/^\/events\/organizations\/[^/]+$/.test(clean)) {
    return '/organizations';
  }

  return '/other';
}

export function isTrackedScreen(screen: TrialScreen): screen is TrialTrackedScreen {
  return TRACKED_SET.has(screen);
}

export function isHeatmapScreen(screen: TrialScreen): screen is TrialHeatmapScreen {
  return HEATMAP_SET.has(screen);
}

/** The parts of the screen at this address that may ask for a click heatmap. */
export function heatmapPartsAt(pathname: string): readonly TrialHeatmapPart[] {
  const clean = pathname.replace(/\/+$/, '');
  return clean === '/peers' || clean === '/join' ? trialHeatmapParts[clean] : [];
}

/** The part a click landed in: named by the page, and one its address may have. */
export function heatmapPartOf(
  target: EventTarget | null,
  pathname: string,
): TrialHeatmapPart | null {
  if (!(target instanceof Element)) return null;
  const named = target.closest('[data-trial-map]')?.getAttribute('data-trial-map');
  return heatmapPartsAt(pathname).find((part) => part === named) ?? null;
}

/** Masked replay's own, shorter list: a heatmap screen is not a replay screen. */
export function isReplayScreen(screen: TrialScreen): screen is TrialReplayScreen {
  return REPLAY_SET.has(screen);
}

/** Screens where the voluntary pre-login or signed-in consent notice may show. */
export function isBannerEligiblePath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/join') return true;
  const screen = classifyTrialScreen(clean);
  return isTrackedScreen(screen);
}

export type ReferrerClass = 'direct' | 'search' | 'social' | 'internal' | 'other';

const SEARCH_HOSTS = /(?:^|\.)(?:google|bing|duckduckgo|yahoo|ecosia|kagi|search\.brave)\./i;
const SOCIAL_HOSTS =
  /(?:^|\.)(?:facebook|fb|instagram|x|twitter|t\.co|linkedin|reddit|tiktok|youtube|threads|bsky)\./i;

export function classifyReferrer(referrer: string, currentOrigin: string): ReferrerClass {
  if (!referrer) return 'direct';
  try {
    const parsed = new URL(referrer);
    if (parsed.origin === currentOrigin) return 'internal';
    if (SEARCH_HOSTS.test(parsed.hostname)) return 'search';
    if (SOCIAL_HOSTS.test(parsed.hostname)) return 'social';
    return 'other';
  } catch {
    return 'other';
  }
}

/** Keep only normalized first-party bundle frames matching the gateway regex. */
export function sanitizeSourceFrame(frame: string | undefined): string | undefined {
  if (!frame) return undefined;
  return SOURCE_FRAME_RE.test(frame) ? frame : undefined;
}
