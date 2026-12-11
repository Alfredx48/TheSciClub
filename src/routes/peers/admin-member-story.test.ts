import { describe, expect, it } from 'vitest';
import { hoursAgo, sentLines } from '@/routes/peers/admin-member-story';

const NOW = Date.parse('2026-12-10T20:00:00Z');
const hoursBack = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

describe('a member’s page, for administrators', () => {
  // The owner, 2026-12-10: last active in hours; and the latest of what was sent, each way.
  it('says how many hours ago, whole hours down, with days past two of them, and what was sent last', () => {
    expect(hoursAgo(hoursBack(0.5), NOW)).toBe('Under an hour ago');
    expect(hoursAgo(hoursBack(-0.1), NOW)).toBe('Under an hour ago');
    expect(hoursAgo(hoursBack(1), NOW)).toBe('1 hour ago');
    expect(hoursAgo(hoursBack(47.9), NOW)).toBe('47 hours ago');
    expect(hoursAgo(hoursBack(53), NOW)).toBe('53 hours ago (2 days)');
    expect(hoursAgo(hoursBack(1000), NOW)).toBe('1,000 hours ago (41 days)');

    expect(
      sentLines(
        {
          push: { at: hoursBack(3), kind: 'profile_reminder', outcome: 'sent' },
          email: { at: hoursBack(80), subject: 'Your invite', outcome: 'bounced' },
          text: null,
        },
        NOW,
      ),
    ).toEqual([
      { what: 'Notification · Profile reminder', when: '3 hours ago' },
      { what: 'Email · Your invite (bounced)', when: '3 days ago' },
      { what: 'No text sent', when: null },
    ]);
  });
});
