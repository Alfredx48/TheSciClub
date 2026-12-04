/**
 * The app's walkthrough for a new member (the owner, 2026-12-03): one or two
 * things circled on each of the five tabs, with a line on what it is for. It waits
 * for the member's first visit to Home after signing up, and shows once.
 *
 * Kept on the device, under the member's id: a member who joins on a phone and
 * later opens the club in a browser is told nothing new there, which is fine.
 */

export interface IntroStep {
  /** The tab it shows on. */
  path: string;
  /** `data-intro` on the thing it circles. */
  target: string;
  text: string;
}

export const INTRO_STEPS: readonly IntroStep[] = [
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

/** Signing up finished: the walkthrough waits for Home. */
export function markIntroPending(memberId: string): void {
  try {
    localStorage.setItem(key(memberId), 'pending');
  } catch {
    // Private browsing: no walkthrough, which is no harm.
  }
}

export function introPending(memberId: string): boolean {
  try {
    return localStorage.getItem(key(memberId)) === 'pending';
  } catch {
    return false;
  }
}

/** Finished or skipped: never again on this device. */
export function markIntroDone(memberId: string): void {
  try {
    localStorage.setItem(key(memberId), 'done');
  } catch {
    // As above.
  }
}
