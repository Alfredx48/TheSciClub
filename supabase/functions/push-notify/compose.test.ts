// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  combineOrgEvents,
  compose,
  LIKED_LENGTH,
  type Owed,
  PREVIEW_LENGTH,
  plainPost,
  shorten,
  withTag,
} from './compose.ts';

const owed = (over: Partial<Owed>): Owed => ({
  endpoint: 'https://web.push.apple.com/x',
  p256dh: 'p',
  auth: 'a',
  kind: 'direct',
  actor_name: 'Bo',
  body: 'See you Friday',
  photo_count: 0,
  subject: null,
  detail: null,
  url: '/chat/t/abc',
  tag: 'thread:abc',
  badge: null,
  ...over,
});

describe('compose', () => {
  it('titles a direct message with who sent it, and says what it said', () => {
    expect(compose(owed({}))).toEqual({
      title: 'Bo',
      body: 'See you Friday',
      url: '/chat/t/abc?n=thread%3Aabc',
      tag: 'thread:abc',
    });
  });

  it('titles a group message Group chat when unnamed, with who sent it before the words', () => {
    expect(compose(owed({ kind: 'group', body: 'Who is driving?' }))).toMatchObject({
      title: 'Group chat',
      body: 'Bo: Who is driving?',
    });
  });

  // The owner, 2026-11-05: and which group; first, since 2026-11-13.
  it('names the group a message is in, when it has a name', () => {
    expect(
      compose(owed({ kind: 'group', body: 'Who is driving?', subject: 'Weekend Crew' })),
    ).toMatchObject({ title: 'Weekend Crew', body: 'Bo: Who is driving?' });
  });

  // 20261105160000: one push per 2 minutes says how many are unread.
  it('says how many messages are unread when more than one', () => {
    expect(compose(owed({ detail: '3' }))).toMatchObject({
      title: 'Bo · 3 new',
      body: 'See you Friday',
      tag: 'thread:abc',
    });
    expect(compose(owed({ kind: 'group', body: 'Who is driving?', detail: '5' }))).toMatchObject({
      title: 'Group chat · 5 new',
      body: 'Bo: Who is driving?',
    });
    expect(
      compose(owed({ kind: 'group', body: 'Who is driving?', detail: '5', subject: 'Crew' }))
        ?.title,
    ).toBe('Crew · 5 new');
    expect(compose(owed({ kind: 'group', body: '', detail: '2' }))?.body).toBe(
      'Bo: Shared a post.',
    );
  });

  it('reads a count of one, or none, as a single message', () => {
    expect(compose(owed({ detail: '1' }))?.title).toBe('Bo');
    expect(compose(owed({ kind: 'group', detail: 'x' }))?.title).toBe('Group chat');
  });

  // The owner, 2026-10-01: a reply says who, and what they replied, cut short.
  it('says who replied to a topic and what they said', () => {
    const reply = compose(
      owed({
        kind: 'reply',
        body: 'Try it after breakfast',
        url: '/chat/rooms/r/topics/t',
        tag: 'topic:t',
      }),
    );
    expect(reply).toEqual({
      title: 'Bo replied to your post',
      body: 'Try it after breakfast',
      url: '/chat/rooms/r/topics/t?n=topic%3At',
      tag: 'topic:t',
    });
  });

  it('cuts a long reply short, as a message is', () => {
    const shown = compose(owed({ kind: 'reply', body: 'word '.repeat(100) }));
    expect(Array.from(shown?.body ?? '').length).toBeLessThanOrEqual(PREVIEW_LENGTH);
    expect(shown?.body.endsWith('…')).toBe(true);
  });

  it('says a reply sent a photograph when it has no words', () => {
    expect(compose(owed({ kind: 'reply', body: '', photo_count: 1 }))?.body).toBe(
      'Sent a photograph.',
    );
  });

  // An older push_owed, before 20261003000000, sends no body for a reply.
  it('falls back to who replied when no words arrive', () => {
    expect(compose(owed({ kind: 'reply', body: null }))?.body).toBe('Bo replied to your post.');
  });

  it('cuts a long message short', () => {
    const long = 'word '.repeat(100);
    const shown = compose(owed({ body: long }));
    expect(Array.from(shown?.body ?? '').length).toBeLessThanOrEqual(PREVIEW_LENGTH);
    expect(shown?.body.endsWith('…')).toBe(true);
  });

  it('says a photograph was sent when there are no words', () => {
    expect(compose(owed({ body: '', photo_count: 1 }))?.body).toBe('Sent a photograph.');
    expect(compose(owed({ body: '', photo_count: 3 }))?.body).toBe('Sent 3 photographs.');
  });

  it('says a post was shared, without quoting it, when there is nothing else', () => {
    expect(compose(owed({ body: '', photo_count: 0 }))?.body).toBe('Shared a post.');
    expect(compose(owed({ kind: 'group', body: '', photo_count: 0 }))?.body).toBe(
      'Bo: Shared a post.',
    );
    expect(compose(owed({ body: 'Thought of you', photo_count: 0 }))?.body).toBe('Thought of you');
  });

  it('prefers the words when there are both', () => {
    expect(compose(owed({ body: 'Look at this', photo_count: 2 }))?.body).toBe('Look at this');
  });

  it('names somebody who has left as a member', () => {
    expect(compose(owed({ actor_name: null }))?.title).toBe('A member');
    expect(compose(owed({ actor_name: '  ' }))?.title).toBe('A member');
  });

  it('carries the badge to the app icon when it has one, whatever the kind', () => {
    expect(compose(owed({ badge: 3 }))?.badge).toBe(3);
    expect(compose(owed({ badge: 0 }))?.badge).toBe(0);
    expect(compose(owed({ kind: 'like', badge: 2 }))?.badge).toBe(2);
    expect(compose(owed({ kind: 'reaction', detail: 'post:👍', badge: 4 }))?.badge).toBe(4);
    expect(compose(owed({}))).not.toHaveProperty('badge');
  });

  it('says somebody replied in a topic the member posted in, and what they said', () => {
    expect(compose(owed({ kind: 'reply_participant', body: 'Same here' }))).toMatchObject({
      title: 'Bo replied to a post you replied to',
      body: 'Same here',
    });
    expect(compose(owed({ kind: 'reply_participant', body: null }))?.body).toBe(
      'Bo replied to a post you replied to.',
    );
  });

  // The owner, 2026-10-01: one per like, to the author, quoting their own post.
  it('says who liked a post and quotes the start of it', () => {
    expect(
      compose(
        owed({ kind: 'like', body: 'Try it after breakfast', detail: 'post', tag: 'like:p' }),
      ),
    ).toMatchObject({
      title: 'Bo liked your reply',
      body: '“Try it after breakfast”',
      tag: 'like:p',
    });
  });

  it('says topic when the liked post opened the topic', () => {
    expect(
      compose(owed({ kind: 'like', body: 'Morning or evening?', detail: 'topic' }))?.title,
    ).toBe('Bo liked your post');
  });

  it('quotes no more than the start of a long post', () => {
    const shown = compose(owed({ kind: 'like', body: 'word '.repeat(60), detail: 'post' }));
    // Two quotation marks around at most LIKED_LENGTH characters.
    expect(Array.from(shown?.body ?? '').length).toBeLessThanOrEqual(LIKED_LENGTH + 2);
    expect(shown?.body.endsWith('…”')).toBe(true);
  });

  it('says a liked photograph is one when the post has no words', () => {
    expect(compose(owed({ kind: 'like', body: '', photo_count: 1 }))?.body).toBe(
      'Your photograph.',
    );
  });

  // The owner, 2026-10-27: a reaction notifies the author, as a like does.
  it('says who reacted with what, and quotes the message', () => {
    expect(
      compose(
        owed({
          kind: 'reaction',
          body: 'See you *Friday*',
          detail: 'message:👍',
          url: '/chat/t/t1?message=m1',
          tag: 'reaction:m1',
        }),
      ),
    ).toMatchObject({
      title: 'Bo 👍 your message',
      // A message is not formatted, so its asterisks stay.
      body: '“See you *Friday*”',
      url: '/chat/t/t1?message=m1&n=reaction%3Am1',
      tag: 'reaction:m1',
    });
  });

  it('says post or topic for a reaction in a room, without the formatting', () => {
    expect(
      compose(owed({ kind: 'reaction', body: '**Bring water**', detail: 'post:❤️' })),
    ).toMatchObject({ title: 'Bo ❤️ your reply', body: '“Bring water”' });
    expect(compose(owed({ kind: 'reaction', body: 'Morning?', detail: 'topic:🎉' }))?.title).toBe(
      'Bo 🎉 your post',
    );
  });

  it('still says something for a reaction with no words or emoji', () => {
    expect(compose(owed({ kind: 'reaction', body: '', detail: 'message:' }))?.body).toBe(
      'Bo reacted to your message.',
    );
    expect(
      compose(owed({ kind: 'reaction', body: '', photo_count: 2, detail: 'post:😮' }))?.body,
    ).toBe('Your photograph.');
  });

  // 20261029070000: an @username in a post or a topic's opening post.
  it('says who mentioned the member, with the words, and post or topic', () => {
    expect(
      compose(
        owed({
          kind: 'mention',
          body: 'Ask **@ana** about ramps',
          detail: 'post',
          url: '/chat/rooms/r/topics/t1?post=p1',
          tag: 'mention:p1',
        }),
      ),
    ).toMatchObject({
      title: 'Bo mentioned you in a reply',
      body: 'Ask @ana about ramps',
      url: '/chat/rooms/r/topics/t1?post=p1&n=mention%3Ap1',
      tag: 'mention:p1',
    });
    expect(compose(owed({ kind: 'mention', body: 'Hi @ana', detail: 'topic' }))?.title).toBe(
      'Bo mentioned you in a post',
    );
    expect(compose(owed({ kind: 'mention', body: '', photo_count: 1 }))?.body).toBe(
      'Sent a photograph.',
    );
  });

  // 20261029100000: a club partner introduces two members.
  it('says who would introduce the member to whom, with the note', () => {
    expect(
      compose(
        owed({
          kind: 'introduction',
          body: 'You are both C6 and in San Jose.',
          subject: 'Maya Local',
          detail: 'asked',
          url: '/introductions/i1',
          tag: 'introduction:i1',
        }),
      ),
    ).toEqual({
      title: 'Bo would like to introduce you to Maya Local',
      body: 'You are both C6 and in San Jose.',
      url: '/introductions/i1?n=introduction%3Ai1',
      tag: 'introduction:i1',
    });
  });

  // 20261107100000: subject is what the asker is to the reader.
  it('asks for a family link, saying as what, and tells the asker of a yes', () => {
    const asked = owed({
      kind: 'family_link',
      subject: 'parent',
      detail: 'asked',
      url: '/peers/m1',
      tag: 'family:f1:asked',
    });
    expect(compose(asked)).toEqual({
      title: 'Family link',
      body: 'Bo asked to be linked to you as family, as your parent.',
      url: '/peers/m1?n=family%3Af1%3Aasked',
      tag: 'family:f1:asked',
    });
    expect(compose({ ...asked, subject: 'family' })?.body).toBe(
      'Bo asked to be linked to you as family.',
    );
    expect(compose({ ...asked, detail: 'linked' })?.body).toBe(
      'Bo said yes. You are linked as family.',
    );
  });

  it('tells the partner the introduction is open, and who said yes last', () => {
    expect(
      compose(
        owed({
          kind: 'introduction',
          actor_name: 'Sam Local',
          body: 'You are both C6.',
          subject: 'Maya & Sam',
          detail: 'opened',
          url: '/chat/t/t1',
          tag: 'introduction:i1:opened',
        }),
      ),
    ).toMatchObject({ title: 'Maya & Sam is open', body: 'Sam Local said yes.' });
    expect(compose(owed({ kind: 'introduction', detail: 'opened', subject: null }))?.title).toBe(
      'Your introduction is open',
    );
  });

  it('says who added the member to a group, and not which group', () => {
    expect(compose(owed({ kind: 'group_add', body: null }))).toMatchObject({
      title: 'Added to a group',
      body: 'Bo added you to a group.',
    });
  });

  // A report names nobody and quotes nothing, whatever arrives with it.
  it('says only that there is a report', () => {
    const report = compose(owed({ kind: 'report', actor_name: 'Bo', body: 'awful words' }));
    expect(report?.title).toBe('New report');
    expect(JSON.stringify(report)).not.toMatch(/Bo|awful/);
  });

  it('says who joined on an invite', () => {
    expect(
      compose(
        owed({
          kind: 'invite_joined',
          actor_name: 'Ana',
          body: null,
          url: '/invites',
          tag: 'joined:m-ana',
        }),
      ),
    ).toMatchObject({
      title: 'Somebody you invited joined',
      body: 'Ana joined the club.',
      // Their profile, not the invites page (2026-12-13).
      url: '/peers/m-ana?n=joined%3Am-ana',
    });
  });

  it('reminds of tomorrow’s event by name and time', () => {
    expect(
      compose(owed({ kind: 'event_reminder', subject: 'Adaptive handcycling', detail: '10:00am' })),
    ).toMatchObject({
      title: 'Tomorrow: Adaptive handcycling',
      body: "You're going. It starts at 10:00am.",
    });
  });

  // 20261028980000: ten minutes before, too.
  it('says an event is starting soon, ten minutes before', () => {
    expect(
      compose(owed({ kind: 'event_starting', subject: 'Adaptive handcycling', detail: '10:00am' })),
    ).toMatchObject({
      title: 'Starting soon: Adaptive handcycling',
      body: "You're going. It starts at 10:00am.",
    });
    expect(compose(owed({ kind: 'event_starting', subject: null }))).toBeNull();
  });

  it('counts new events from a followed organization', () => {
    expect(compose(owed({ kind: 'org_events', subject: 'NorCal SCI', detail: '3' }))).toMatchObject(
      {
        title: 'New from NorCal SCI',
        body: '3 new events.',
      },
    );
    expect(compose(owed({ kind: 'org_events', subject: 'NorCal SCI', detail: '1' }))?.body).toBe(
      '1 new event.',
    );
  });

  // The owner, 2026-12-25: four arrived at once.
  it('combines several organizations’ new events into one push for each device', () => {
    const from = (endpoint: string, subject: string, detail: string) =>
      owed({ endpoint, kind: 'org_events', subject, detail, url: `/o/${subject}`, tag: subject });
    const reminder = owed({ endpoint: 'one', kind: 'event_reminder', subject: 'Picnic' });
    const alone = from('two', 'Crew', '1');
    const rows = combineOrgEvents([
      from('one', 'Crew', '1'),
      reminder,
      alone,
      from('one', 'NorCal SCI', '2'),
      from('one', 'Broken', 'many'),
    ]);
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual(reminder);
    expect(rows).toContainEqual(alone);
    const combined = rows.find((row) => row.organizations);
    expect(combined?.endpoint).toBe('one');
    expect(combined && compose(combined)).toEqual({
      title: '3 new events',
      body: 'From NorCal SCI and Crew.',
      url: '/notifications?n=org_events',
      tag: 'org_events',
    });

    const many = Array.from({ length: 9 }, (_, i) => from('one', `Adaptive Sports Club ${i}`, '1'));
    const [crowded] = combineOrgEvents(many);
    expect(crowded && compose(crowded)?.body).toMatch(
      /^From Adaptive Sports Club 0, .* and [2-8] more\.$/,
    );
  });

  it('names the event an org admin told them of, and its organization', () => {
    const told = owed({ kind: 'event_notice', actor_name: 'NorCal SCI', subject: 'Handcycling' });
    expect(compose(told)).toMatchObject({
      title: 'Handcycling',
      body: 'From NorCal SCI. Are you going?',
    });
    expect(compose({ ...told, detail: 'again' })?.title).toBe('Reminder: Handcycling');
    expect(compose({ ...told, actor_name: null })?.body).toBe(
      'From an organization you belong to. Are you going?',
    );
    expect(compose({ ...told, subject: null })).toBeNull();
  });

  it('names the grant and when it closes', () => {
    expect(
      compose(
        owed({
          kind: 'grant_open',
          subject: 'Kelly Brush Foundation',
          body: 'Active Fund',
          detail: 'Nov 15',
        }),
      ),
    ).toMatchObject({
      title: 'Kelly Brush Foundation: applications open',
      body: 'Active Fund is open until Nov 15.',
    });
    expect(
      compose(owed({ kind: 'grant_open', subject: 'Kelly Brush Foundation', body: null })),
    ).toBeNull();
  });

  it('sends nothing for a daily kind that arrived without what it needs', () => {
    expect(compose(owed({ kind: 'event_reminder', subject: null }))).toBeNull();
    expect(compose(owed({ kind: 'org_events', subject: 'NorCal SCI', detail: 'many' }))).toBeNull();
  });

  it('reminds a member of the step left, and opens it', () => {
    expect(
      compose(
        owed({
          kind: 'profile_reminder',
          detail: 'details',
          url: '/profile/details',
          tag: 'profile:details',
        }),
      ),
    ).toMatchObject({ title: 'Finish your profile', url: '/profile/details?n=profile%3Adetails' });
    expect(
      compose(
        owed({
          kind: 'profile_reminder',
          detail: 'profile',
          url: '/profile?resume',
          tag: 'profile:profile',
        }),
      ),
    ).toMatchObject({ title: 'Finish your profile', url: '/profile?resume&n=profile%3Aprofile' });
  });

  it('counts the week’s blocks for an administrator, naming nobody', () => {
    const weekly = owed({
      kind: 'blocks_weekly',
      actor_name: null,
      body: null,
      detail: '3',
      url: '/admin?tab=reports#blocks',
      tag: 'blocks:2026-10-26',
    });
    expect(compose(weekly)).toEqual({
      title: 'Blocks this week',
      body: '3 members were blocked this week. Open Admin to see the list.',
      // The tag goes before the fragment, which the Reports tab reads.
      url: '/admin?tab=reports&n=blocks%3A2026-10-26#blocks',
      tag: 'blocks:2026-10-26',
    });
    expect(compose({ ...weekly, detail: '1' })?.body).toBe(
      '1 member was blocked this week. Open Admin to see the list.',
    );
    expect(compose({ ...weekly, detail: '0' })).toBeNull();
    expect(compose({ ...weekly, detail: null })).toBeNull();
  });

  // The owner, 2026-10-28: pressing one clears that one (20261028900000).
  it('puts the tag in the address, for the app to hand back when pressed', () => {
    expect(withTag('/events/e1', 'event:e1')).toBe('/events/e1?n=event%3Ae1');
    expect(withTag('/chat/t/t1?message=m1', 'thread:t1')).toBe(
      '/chat/t/t1?message=m1&n=thread%3At1',
    );
    expect(withTag('/admin?tab=reports#blocks', 'blocks:d')).toBe(
      '/admin?tab=reports&n=blocks%3Ad#blocks',
    );
    expect(withTag('/invites', '')).toBe('/invites');
  });

  it('sends nothing for a kind it does not know', () => {
    expect(compose(owed({ kind: 'room' }))).toBeNull();
  });
});

describe('shorten', () => {
  it('leaves a short message alone, whitespace collapsed', () => {
    expect(shorten('  See   you\nFriday  ')).toBe('See you Friday');
  });

  it('cuts at a word near the end rather than through one', () => {
    const text = `${'a'.repeat(100)} ${'b'.repeat(30)}`;
    expect(shorten(text)).toBe(`${'a'.repeat(100)}…`);
  });

  it('cuts through a word when the last space is too far back', () => {
    const text = `hi ${'b'.repeat(200)}`;
    expect(Array.from(shorten(text)).length).toBe(PREVIEW_LENGTH);
  });

  it('never splits an emoji in half', () => {
    const text = '🙂'.repeat(200);
    const shown = shorten(text);
    expect(Array.from(shown).length).toBe(PREVIEW_LENGTH);
    expect(shown).not.toContain('�');
    expect(
      Array.from(shown)
        .slice(0, -1)
        .every((c) => c === '🙂'),
    ).toBe(true);
  });
});

// 2026-10-11: a room post can be formatted; a notification is plain text.
describe('a formatted post in a notification', () => {
  it('drops the marks from a reply and keeps the words', () => {
    expect(
      compose(owed({ kind: 'reply', body: '**Gate check** it, and take the *joystick*' }))?.body,
    ).toBe('Gate check it, and take the joystick');
    expect(
      compose(owed({ kind: 'reply_participant', body: '## Tips\n- [United](https://united.com)' }))
        ?.body,
    ).toBe('Tips United');
  });

  it('asks how the event was', () => {
    const asked = owed({ kind: 'event_followup', subject: 'Climbing' });
    expect(compose(asked)?.title).toBe('How was Climbing?');
    expect(compose({ ...asked, subject: null })).toBeNull();
  });

  it('tells administrators who asked to add an organization, and whoever asked the answer', () => {
    const asked = owed({
      kind: 'organization_request',
      subject: 'Rolling Hikers',
      detail: 'asked',
    });
    expect(compose(asked)?.title).toBe('Organization to approve');
    expect(compose({ ...asked, detail: 'approved' })?.body).toBe('Rolling Hikers is in the club.');
    expect(compose({ ...asked, detail: 'declined' })?.title).toBe('Organization not added');
    expect(compose({ ...asked, subject: null })).toBeNull();
  });

  it('says what became of a calendar invitation, and nothing without a name or a state', () => {
    const told = owed({ kind: 'calendar_invite', subject: 'Weekly', detail: 'held' });
    expect(compose(told)?.title).toBe('Waiting for approval');
    expect(compose(told)?.body).toBe('Approve Weekly to put it on the calendar.');
    expect(compose({ ...told, detail: 'added' })?.body).toBe('Weekly is on the calendar.');
    expect(compose({ ...told, detail: 'choose' })?.title).toBe('Choose a host');
    expect(compose({ ...told, subject: null })).toBeNull();
    expect(compose({ ...told, detail: null })).toBeNull();
  });

  it('asks whether they made it, and says nothing without an event', () => {
    const due = owed({ kind: 'check_in_reminder', subject: 'Climbing' });
    expect(compose(due)?.title).toBe('Did you make it to Climbing?');
    expect(compose({ ...due, subject: null })).toBeNull();
  });

  it('says who asked to join, and how many once there are several', () => {
    const asked = owed({ kind: 'join_request', subject: 'NorCal SCI', detail: '1' });
    expect(compose(asked)?.body).toBe('Bo asked to join NorCal SCI.');
    expect(compose({ ...asked, detail: '3' })?.body).toBe('3 people asked to join NorCal SCI.');
  });

  it('drops them from the post quoted in a like', () => {
    expect(compose(owed({ kind: 'like', body: '**Bring water**' }))?.body).toBe('“Bring water”');
  });

  it('leaves a message in a conversation as typed', () => {
    expect(compose(owed({ kind: 'direct', body: 'see you at **8**' }))?.body).toBe(
      'see you at **8**',
    );
  });

  it('keeps arithmetic and snake_case', () => {
    expect(plainPost('2 * 3 * 4 and room_one_two')).toBe('2 * 3 * 4 and room_one_two');
  });
});

// The owner, 2026-11-13 (20261113140000): three pushes, then whoever marked it.
describe('an Important message', () => {
  const important = (over: Partial<Owed>) =>
    compose(owed({ kind: 'important', subject: 'Board', body: 'Vote by Friday', ...over }));

  it('says the group, that it is Important, and who said what; then a reminder', () => {
    expect(important({})).toMatchObject({ title: 'Board · Important', body: 'Bo: Vote by Friday' });
    expect(important({ detail: 'reminder' })?.title).toBe('Board · Important, reminder');
    expect(important({ subject: null })?.title).toBe('Group chat · Important');
  });

  it('tells whoever marked it how many have not acknowledged', () => {
    expect(important({ detail: 'waiting:1' })?.body).toMatch(/^1 person hasn’t acknowledged/);
    expect(important({ detail: 'waiting:3' })).toMatchObject({
      title: 'Board · Not yet acknowledged',
    });
    expect(important({ detail: 'waiting:3' })?.body).toMatch(/^3 people haven’t acknowledged/);
  });
});
