/**
 * Tips for a new member (the owner, 2026-12-03): the first time they open each
 * of the five tabs after signing up, one thing on it is circled with a line on
 * what it is for (two on Chats). Each tab's tips show once.
 *
 * Kept on the device, under the member's id: a member who joins on a phone and
 * later opens the club in a browser is told nothing new there, which is fine.
 */

export interface IntroTip {
  /** The tab it shows on. */
  path: string;
  /** `data-intro` on the thing it circles. */
  target: string;
  text: string;
}

export const INTRO_TIPS: readonly IntroTip[] = [
  {
    path: '/home',
    target: 'home-ask',
    text: 'Ask a question and get answers from real people with SCI.',
  },
  {
    path: '/peers',
    target: 'peers-map',
    text: 'Click the map to see peers in your area.',
  },
  {
    path: '/chat',
    target: 'chat-kinds',
    text: 'You can have private discussions with individual members or groups, or explore public discussions in topic-based rooms.',
  },
  {
    path: '/chat',
    target: 'chat-room',
    text: 'We categorize all discussions into topic-based rooms. You can start your own room at the bottom of the page.',
  },
  {
    path: '/events',
    target: 'events-map',
    text: 'See local events and organizations.',
  },
  {
    path: '/me',
    target: 'me-profile',
    text: 'Complete your profile to help the newly injured find peers with similar experiences.',
  },
];

const key = (memberId: string) => `club:intro:${memberId}`;
const tabKey = (memberId: string, path: string) => `club:intro:${memberId}:${path}`;

/** The tips for one tab, in order; none for any other screen. */
export function tipsFor(path: string): IntroTip[] {
  const tab = path.endsWith('/') && path.length > 1 ? path.slice(0, -1) : path;
  return INTRO_TIPS.filter((tip) => tip.path === tab);
}

/** Signing up finished (or the tips were asked for again): every tab's tips wait. */
export function markIntroPending(memberId: string): void {
  try {
    localStorage.setItem(key(memberId), 'pending');
    for (const tip of INTRO_TIPS) localStorage.removeItem(tabKey(memberId, tip.path));
  } catch {
    // Private browsing: no tips, which is no harm.
  }
}

/** Whether this tab's tips are still to show. */
export function tabTipsDue(memberId: string, path: string): boolean {
  const tips = tipsFor(path);
  if (tips.length === 0) return false;
  try {
    return (
      localStorage.getItem(key(memberId)) === 'pending' &&
      localStorage.getItem(tabKey(memberId, tips[0]?.path ?? path)) === null
    );
  } catch {
    return false;
  }
}

/** This tab's tips were read: not again, and none at all once every tab's were. */
export function markTabSeen(memberId: string, path: string): void {
  const tab = tipsFor(path)[0]?.path;
  if (!tab) return;
  try {
    localStorage.setItem(tabKey(memberId, tab), 'seen');
    if (INTRO_TIPS.every((tip) => localStorage.getItem(tabKey(memberId, tip.path)) !== null)) {
      localStorage.setItem(key(memberId), 'done');
      for (const tip of INTRO_TIPS) localStorage.removeItem(tabKey(memberId, tip.path));
    }
  } catch {
    // As above.
  }
}
