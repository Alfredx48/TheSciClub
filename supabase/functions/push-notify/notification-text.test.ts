// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { type DueText, notificationText } from './notification-text.ts';

// 20261215100000: notification texts say how to stop (carriers require it)
// and stay in plain characters, so each part holds 160 of them, not 70.
describe('a notification text', () => {
  const reply = {
    kind: 'reply',
    count: 1,
    actor: 'Jordan Lee',
    place: 'Who’s tried a standing frame?',
    detail: null,
    url: '/chat/topic/t1',
    at: '2026-12-14T01:25:00Z',
  };

  it('says who and where, links to it, and says how to stop', () => {
    const text = notificationText(
      { phone: '+15555550123', name: 'Sam', which: 'roundup', items: [reply] },
      'https://thesciclub.com/',
    );
    expect(text).toBe(
      'The SCI Club: Jordan Lee replied to your post "Who\'s tried a standing frame?". https://thesciclub.com/chat/topic/t1 Reply STOP to stop.',
    );
    expect(text).toMatch(/^[\x20-\x7E]+$/);
  });

  // 20261215110000: with its short code, one text's length, not two; by
  // /notifications, which every iPhone app in use knows.
  it('links by its short code when it has one', () => {
    const due = {
      phone: '+15555550123',
      name: 'Sam',
      which: 'roundup',
      items: [
        {
          ...reply,
          count: 3,
          place: 'Does anyone know if insurance covers a larger quantity based on the brand?',
        },
      ],
      link: 'k3x9p',
    } satisfies DueText;
    const text = notificationText(due, 'https://thesciclub.com');
    expect(text).toBe(
      'The SCI Club: 3 new replies to your post "Does anyone know if insurance covers a larger qua...". thesciclub.com/notifications?t=k3x9p Reply STOP to stop.',
    );
    expect(text.length).toBeLessThanOrEqual(160);
    // 20261216110000: by /t/ where every app the member uses knows it.
    expect(notificationText({ ...due, short_link: true }, 'https://thesciclub.com')).toContain(
      '. thesciclub.com/t/k3x9p Reply STOP',
    );
  });

  it('names two and counts the rest', () => {
    const items = [reply, { ...reply, actor: 'Riley Chen' }, { ...reply, actor: 'Morgan' }];
    expect(
      notificationText(
        { phone: '+15555550123', name: null, which: 'instant', items },
        'https://x.org',
      ),
    ).toBe(
      'The SCI Club: 3 new things for you: Jordan Lee replied to your post "Who\'s tried a standing frame?"; Riley Chen replied to your post "Who\'s tried a standing frame?", and 1 more. https://x.org/notifications Reply STOP to stop.',
    );
  });
});
