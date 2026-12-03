import { describe, expect, it } from 'vitest';
import { unknownPlaceholder } from '@/routes/peers/create-email-editor';
import { QUESTIONS } from '@/routes/profile/questions';
import ANSWERED_SQL from '../../../supabase/migrations/20261121020000_an_admin_sees_whether_a_profile_is_complete.sql?raw';
import {
  fillMessage,
  MENTOR_ASK_SUBJECT,
  mentorAskBody,
  mentorAskMailto,
  mentorAskSms,
  profileComplete,
  SEND_GAP_MS,
  sentUntil,
} from './mentor-ask-email';

describe('mentorAskMailto', () => {
  it('opens a mail app on the right address, subject and whole body', () => {
    const link = mentorAskMailto({
      to: 'lake+sci@example.com',
      member: 'Lake&Jo Thompson',
      admin: 'Wojtek Poppe',
    });
    const url = new URL(link);
    expect(url.protocol).toBe('mailto:');
    expect(decodeURIComponent(url.pathname)).toBe('lake+sci@example.com');
    // Read as a mail app does: an "&" in a name must not end the body.
    expect(url.searchParams.get('subject')).toBe(MENTOR_ASK_SUBJECT);
    const body = url.searchParams.get('body') ?? '';
    expect(body.startsWith('Hey Lake&Jo,\r\n\r\nThank you for joining')).toBe(true);
    expect(body.endsWith('Best,\r\nWojtek')).toBe(true);
    expect(body.replace(/\r\n/g, '\n')).toBe(mentorAskBody({ member: 'Lake&Jo', admin: 'Wojtek' }));
  });
});

describe('a saved message (20261203100000)', () => {
  it('fills in every name and the link, in the subject too, and drops "Best," without a name', () => {
    const link = mentorAskMailto({
      to: 'lake@example.com',
      member: 'Lake Thompson',
      admin: 'Wojtek Poppe',
      link: 'https://thesciclub.com/me?ref=abc',
      message: {
        subject: '{first name}, a minute?',
        body: 'Hi {first name}, {first name}!\n{profile link}\nBest,\n{my name}',
      },
    });
    const url = new URL(link);
    expect(url.searchParams.get('subject')).toBe('Lake, a minute?');
    expect(url.searchParams.get('body')).toBe(
      'Hi Lake, Lake!\r\nhttps://thesciclub.com/me?ref=abc\r\nBest,\r\nWojtek',
    );
    expect(fillMessage('Best,\n{my name}', { member: '', admin: null })).toBe('Best');
    // A mistyped one would go out as typed, so the editor stops it.
    expect(unknownPlaceholder('Hi {first name}, {profile link} {my name}')).toBeNull();
    expect(unknownPlaceholder('Hi {firstname}')).toBe('{firstname}');
  });
});

describe('mentorAskSms', () => {
  it('opens Messages on the number with the whole message and no subject', () => {
    const link = mentorAskSms({
      to: '14085550112',
      member: 'Lake&Jo Thompson',
      admin: 'Wojtek Poppe',
    });
    // "?&body=" is the spelling iPhone and Android both read.
    const start = 'sms:+14085550112?&body=';
    expect(link.startsWith(start)).toBe(true);
    const sent = link.slice(start.length);
    // An "&" in a name must not end the body early.
    expect(sent).not.toContain('&');
    expect(decodeURIComponent(sent)).toBe(mentorAskBody({ member: 'Lake&Jo', admin: 'Wojtek' }));
    expect(decodeURIComponent(sent)).not.toContain(MENTOR_ASK_SUBJECT);
  });
});

describe('profileComplete', () => {
  // What admin_member_answered (20261121020000) hands back: 'x' for words and
  // list items, never the answers themselves.
  const everything = (): Record<string, unknown> => {
    const row: Record<string, unknown> = { injury_type: 'quad', declined: [], has_children: false };
    for (const q of QUESTIONS) {
      if (q.column in row) continue;
      row[q.column] = q.kind === 'many' ? ['x'] : q.kind === 'yesno' ? true : 'x';
    }
    return row;
  };

  it('is complete, and the button goes, only when every question that applies is dealt with', () => {
    expect(profileComplete(everything())).toBe(true);
    // Having children asks when, as the Me tab does.
    expect(profileComplete({ ...everything(), has_children: true, children_when: null })).toBe(
      false,
    );
    expect(profileComplete({ ...everything(), how_injured: null, declined: ['howInjured'] })).toBe(
      true,
    );
    expect(profileComplete({ ...everything(), bio: '' })).toBe(false);
  });

  it('is told about every question the profile asks', () => {
    // A question added later and not to the function's list would never count
    // as answered, so its button would never go.
    for (const q of QUESTIONS) expect(ANSWERED_SQL).toContain(`'${q.column}'`);
  });
});

describe('sentUntil', () => {
  it('opens Create email 72 hours after the latest Confirm sent, by anybody', () => {
    // Nothing confirmed, or a database before Confirm sent: never grey.
    expect(sentUntil([])).toBeNull();
    expect(sentUntil([{ sentAt: null }])).toBeNull();
    // The latest of several administrators counts, across a change of day.
    const until = sentUntil([
      { sentAt: '2026-11-29T22:00:00Z' },
      { sentAt: null },
      { sentAt: '2026-11-30T07:30:00Z' },
    ]);
    expect(until).toBe(Date.parse('2026-12-03T07:30:00Z'));
    expect(SEND_GAP_MS).toBe(72 * 60 * 60 * 1000);
  });
});
