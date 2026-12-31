/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface Window {
  /** public/failure.js: show the failure screen in place of a blank page. */
  __clubFailed?: () => void;
  /** public/failure.js: the app has started; its own errors no longer show the screen. */
  __clubStarted?: () => void;
}

interface ImportMetaEnv {
  /** The map's tiles folder (src/lib/map/tiles.ts); /tiles/ when unset. */
  readonly VITE_MAP_TILES_BASE?: string;
  /** The day this copy of the app was built (vite.config.ts). */
  readonly VITE_APP_BUILT?: string;
  /** The speed and error log to send to (src/lib/visit-log.ts) from a dev server; none when unset. */
  readonly VITE_VISIT_LOG?: string;
  /** "Text me a code" sign-in (src/lib/phone-sign-in.ts); off when unset. */
  readonly VITE_PHONE_SIGN_IN?: string;
  /** "cycling" keeps the public wiki to handcycling (wiki/sports.ts); every sport with a guide when unset. */
  readonly VITE_WIKI_SPORTS?: string;
  /** Live updates transport: defaults to per-member Broadcast; set "postgres_changes" to fall back. */
  readonly VITE_LIVE_UPDATES?: string;
  /** Tests-only PostHog comparison trial (src/lib/posthog/index.ts); off when unset. */
  readonly VITE_POSTHOG_TRIAL?: string;
  readonly VITE_LIVE_ANALYTICS?: string;
  /** Expected test Supabase URL for native trial builds (no fallback; fail closed when unset). */
  readonly VITE_TRIAL_TEST_URL?: string;
}
