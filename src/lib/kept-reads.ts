import { createContext, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { onForgetSharedReads } from '@/lib/shared-reads';

/**
 * A kept tab (App.tsx KeptTabs) shown again reads again only when its last
 * read is this old, or something it shows may have changed since: this
 * device wrote, or another screen was open (a topic, an event, a form).
 * A tap in the bar refreshes the selected tab; Back can reuse a recent read.
 */
export const KEPT_FRESH_MS = 60_000;

let epoch = 0;
const staleListeners = new Set<() => void>();

/** Anything a tab shows may have changed. */
export function keptReadsStale(): void {
  epoch += 1;
  for (const listener of staleListeners) listener();
}

/** For a shared read to let go with the tabs' (lib/own-row.ts). */
export function onKeptReadsStale(listener: () => void): void {
  staleListeners.add(listener);
}

onForgetSharedReads(keptReadsStale);

export const TabReadVersionContext = createContext(0);
const tabTaps = new Map<string, number>();
const tabVersions = new Map<string, number>();
const tabListeners = new Set<() => void>();

export function refreshTabReads(tab: string, reason: 'tap' | 'reconnect' = 'reconnect'): void {
  if (reason === 'tap') tabTaps.set(tab, (tabTaps.get(tab) ?? 0) + 1);
  tabVersions.set(tab, (tabVersions.get(tab) ?? 0) + 1);
  for (const listener of tabListeners) listener();
}

function subscribeTabs(listener: () => void): () => void {
  tabListeners.add(listener);
  return () => {
    tabListeners.delete(listener);
  };
}

// Reconnecting refreshes reads without resetting a member's search.
export function useTabTapVersion(tab: string): number {
  return useSyncExternalStore(subscribeTabs, () => tabTaps.get(tab) ?? 0);
}

export function useRequestedTabReadVersion(tab: string): number {
  return useSyncExternalStore(subscribeTabs, () => tabVersions.get(tab) ?? 0);
}

export function useTabReadVersion(): number {
  return useContext(TabReadVersionContext);
}

/**
 * For one hook's read: `fresh(key)` when the same read last landed under
 * KEPT_FRESH_MS ago with nothing stale since. `start(key)` returns what to
 * call when the read lands. The record lives in a ref, so only a kept tab
 * shown again, the same component, ever finds it.
 */
export function useKeptRead() {
  const tabVersion = useTabReadVersion();
  const last = useRef<{ key: string; at: number; epoch: number; tabVersion: number } | null>(null);
  return useMemo(
    () => ({
      fresh(key: string): boolean {
        const read = last.current;
        return (
          read !== null &&
          read.key === key &&
          read.epoch === epoch &&
          read.tabVersion === tabVersion &&
          Date.now() - read.at < KEPT_FRESH_MS
        );
      },
      start(key: string): () => void {
        const at = Date.now();
        const started = epoch;
        last.current = null;
        return () => {
          last.current = { key, at, epoch: started, tabVersion };
        };
      },
    }),
    [tabVersion],
  );
}

/** Asked of the server that change nothing a tab shows. */
const QUIET_RPCS = new Set([
  // Read-only RPCs (STABLE, no writes).
  'about_us_team',
  'admin_digest_preview',
  'admin_email_messages',
  'admin_member_answered',
  'admin_member_asks',
  'admin_member_email',
  'admin_member_email_log',
  'admin_member_emails',
  'admin_member_phone',
  'admin_member_share_join',
  'admin_member_story',
  'admin_post_viewers',
  'browse_members',
  'can_see_event',
  'chat_anonymous_writers',
  'chat_important_people',
  'chat_my_important',
  'chat_post_scores',
  'chat_send_typing',
  'chat_viewing',
  'chat_thread_important',
  'chat_unwatch_topic',
  'chat_watch_topic',
  'email_stop_status',
  'event_audience_groups_of',
  'event_audience_hint',
  'event_by_short_link',
  'event_check_in_list',
  'event_declines_for',
  'event_guest_list',
  'event_host_contacts',
  'event_invitation_emails',
  'event_invite_answer',
  'event_invite_tracking',
  'event_join_requests_for',
  'event_people_answers',
  'event_view_stats',
  'event_visibility',
  'home_feed',
  'home_first_cards',
  'home_topics_ranked',
  'i_am_partner',
  'i_can_connect',
  'equipment_history',
  'can_edit_equipment',
  'equipment_suggestions_waiting',
  'i_have_the_app',
  'introduction_for_me',
  'invite_address_for_token',
  'invite_details_for_token',
  'invite_from_for_token',
  'invite_request_choices',
  'joining_is_open',
  'may_change_event',
  'member_family',
  'member_organizations',
  'member_wheelie_points',
  'organization_event_notices',
  'organization_member_count',
  'organization_member_list',
  'organization_member_reviews',
  'organization_people',
  'organization_requests_waiting',
  'organization_suggestions',
  'public_event',
  'qr_code_details',
  'registration_next_step',
  'review_options',
  'reviews_for',
  'search_my_messages',
  'shared_topic_preview',
  'strike_summary',
  'strike_thread',
  'suggest_usernames',
  'username_available',
  'visible_events',
  'wheelie_board',
  'wheelie_board_organizations',
  'wheelie_hall',
  'wheelie_leaderboard',
  // Telemetry and handoff writes that no kept tab displays.
  'chat_mark_posts_seen',
  'home_topics_shown',
  'issue_app_handoff',
  'issue_app_handoff_for',
  'issue_home_screen_handoff',
  'log_app_errors',
  'log_page_speed',
  'note_active_day',
  'note_device',
  'note_in_the_app',
  'note_install_nudge',
  'note_my_push_device',
  'record_event_rsvp_click',
  'record_event_view',
  'record_sign_in',
  'share_link_opened',
  'share_link_tapped',
]);

/** Reads by their names: my_*, map_*, and chat's and events' readers. */
const QUIET_PREFIXES = [
  'my_',
  'map_',
  'events_within_miles',
  'chat_topics_',
  'chat_topic_for',
  'chat_topic_viewed_by_me',
  'chat_topic_room',
  'chat_topic_opening_posts',
  'chat_my_threads',
  'chat_thread_details',
  'chat_shared_posts',
  'chat_post_view_counts',
];

/** Whether a request may change what a tab shows. Unknown kinds count. */
export function isWrite(method: string, url: string): boolean {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return true;
  }
  const rpc = /\/rest\/v1\/rpc\/([^/?]+)/.exec(path)?.[1];
  if (rpc) return !QUIET_RPCS.has(rpc) && !QUIET_PREFIXES.some((p) => rpc.startsWith(p));
  // Signing photographs' addresses is a read; a token refresh changes nothing shown.
  if (path.includes('/storage/v1/object/sign/')) return false;
  if (path.endsWith('/auth/v1/token') || path.endsWith('/auth/v1/logout')) return false;
  return true;
}

function requestParts(input: RequestInfo | URL, init?: RequestInit): [string, string] {
  if (typeof input === 'string') return [init?.method ?? 'GET', input];
  if (input instanceof URL) return [init?.method ?? 'GET', input.href];
  return [init?.method ?? input.method, input.url];
}

let reading = 0;
const readingListeners = new Set<() => void>();

/** Reads sent and not yet landed, failed or aborted. */
export function readsInFlight(): number {
  return reading;
}

/** Told each time a read is sent and each time one ends. Returns how to stop. */
export function onReadsInFlight(listener: () => void): () => void {
  readingListeners.add(listener);
  return () => {
    readingListeners.delete(listener);
  };
}

function countReads(by: number) {
  reading = Math.max(0, reading + by);
  for (const listener of readingListeners) listener();
}

/**
 * Wraps the client's fetch: a write makes kept reads stale, sent and landed;
 * a read is counted while it is out, for the tab bar's spinner (app-nav.tsx).
 */
export function noticeWrites(next: typeof fetch): typeof fetch {
  return (input, init) => {
    const [method, url] = requestParts(input, init);
    if (!isWrite(method, url)) {
      countReads(1);
      return next(input, init).finally(() => {
        countReads(-1);
      });
    }
    keptReadsStale();
    return next(input, init).finally(keptReadsStale);
  };
}
