// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  bareAddress,
  calendarFromMime,
  type Deps,
  eventsAddress,
  handle,
  INBOX,
  type Mail,
  type ReceivedEmail,
  type ReceiveResult,
  repliesFor,
  senderOf,
  signatureIsGood,
} from './handler.ts';
import { type InviteEvent, readInvite } from './ics.ts';

const SECRET = `whsec_${btoa('a test signing secret of 32 bytes!')}`;
const NOW = 1_792_700_000_000;

async function sign(body: string, id = 'msg_1', timestamp = String(NOW / 1000)) {
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(atob(SECRET.slice(6)), (c) => c.charCodeAt(0)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${body}`),
  );
  const signature = btoa(
    Array.from(new Uint8Array(mac), (byte) => String.fromCharCode(byte)).join(''),
  );
  return { id, timestamp, signature: `v1,${signature}` };
}

const ICS = [
  'BEGIN:VCALENDAR',
  'METHOD:REQUEST',
  'BEGIN:VEVENT',
  'UID:abc@google.com',
  'DTSTART;TZID=America/Los_Angeles:20261030T183000',
  'DTEND;TZID=America/Los_Angeles:20261030T200000',
  'SUMMARY:Friday Happy Hour',
  'LOCATION:Lakeside Park',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function fakeDeps(o: {
  email?: ReceivedEmail;
  result?: ReceiveResult;
  ics?: string;
}): Deps & { sent: Mail[]; received: unknown[]; waited: number[] } {
  const sent: Mail[] = [];
  const received: unknown[] = [];
  const waited: number[] = [];
  return {
    sent,
    received,
    waited,
    secret: SECRET,
    site: 'https://thesciclub.com',
    fetchEmail: () =>
      Promise.resolve(
        o.email ?? {
          from: 'NorCal SCI <rep@norcalsci.org>',
          to: ['events@thesciclub.com'],
          authentication: { dmarc: 'pass' },
          attachments: [{ id: 'att1', filename: 'invite.ics', content_type: 'text/calendar' }],
        },
      ),
    fetchAttachment: () => Promise.resolve(o.ics ?? ICS),
    fetchText: () => Promise.resolve(null),
    receive: (sender: string, verified: boolean, tag: string | null, invite: InviteEvent) => {
      received.push({ sender, verified, tag, title: invite.title });
      return Promise.resolve(
        o.result ?? { outcome: 'added', event: 'e1', organization: 'NorCal SCI', invite: 'i1' },
      );
    },
    send: (mail) => {
      sent.push(mail);
      return Promise.resolve();
    },
    now: () => NOW,
    wait: (ms) => {
      waited.push(ms);
      return Promise.resolve();
    },
  };
}

const webhook = JSON.stringify({ type: 'email.received', data: { email_id: 'em_1' } });

describe('the webhook’s signature', () => {
  it('takes Resend’s, and nothing else', async () => {
    const headers = await sign(webhook);
    expect(await signatureIsGood(SECRET, headers, webhook, NOW)).toBe(true);
    expect(await signatureIsGood(SECRET, headers, `${webhook} `, NOW)).toBe(false);
    expect(await signatureIsGood(SECRET, { ...headers, signature: 'v1,bad' }, webhook, NOW)).toBe(
      false,
    );
    expect(await signatureIsGood('', headers, webhook, NOW)).toBe(false);
  });

  it('refuses an old delivery, against a replay', async () => {
    const headers = await sign(webhook, 'msg_1', String(NOW / 1000 - 600));
    expect(await signatureIsGood(SECRET, headers, webhook, NOW)).toBe(false);
  });

  it('answers 401 to an unsigned one, and reads nothing', async () => {
    const deps = fakeDeps({});
    const result = await handle(deps, webhook, { id: null, timestamp: null, signature: null });
    expect(result.status).toBe(401);
    expect(deps.received).toHaveLength(0);
  });
});

describe('the address', () => {
  it('finds invites@events.thesciclub.com, which Resend receives directly, and its short code', () => {
    expect(eventsAddress({ from: '', to: ['invites@events.thesciclub.com'] })).toEqual({
      tag: null,
    });
    expect(eventsAddress({ from: '', to: ['Club <Invites+NCS@events.thesciclub.com>'] })).toEqual({
      tag: 'ncs',
    });
    // Zoho's forwarding target is not an address to invite.
    expect(eventsAddress({ from: '', to: [INBOX] })).toBeNull();
    expect(eventsAddress({ from: '', to: ['invites@thesciclub.com'] })).toBeNull();
    expect(eventsAddress({ from: '', to: ['events@events.thesciclub.com'] })).toBeNull();
  });

  it('finds events@thesciclub.com and its short code', () => {
    expect(eventsAddress({ from: '', to: ['events@thesciclub.com'] })).toEqual({ tag: null });
    expect(eventsAddress({ from: '', to: ['Events <events+NCS@thesciclub.com>'] })).toEqual({
      tag: 'ncs',
    });
    expect(
      eventsAddress({ from: '', to: ['x@y.z'], received_for: ['events@thesciclub.com'] }),
    ).toEqual({ tag: null });
    expect(eventsAddress({ from: '', to: ['hello@thesciclub.com'] })).toBeNull();
    // The club does not own thesciclub.org.
    expect(eventsAddress({ from: '', to: ['events@thesciclub.org'] })).toBeNull();
  });

  it('after Zoho forwards it, reads whom it was meant for from the headers', () => {
    const forwarded = (headers: Record<string, string | string[]>) =>
      eventsAddress({ from: '', to: [INBOX], received_for: [INBOX], headers });
    expect(forwarded({ To: 'NorCal SCI Events <events@thesciclub.com>' })).toEqual({ tag: null });
    expect(forwarded({ cc: ['a@b.c, "Club" <events+NCS@thesciclub.com>'] })).toEqual({
      tag: 'ncs',
    });
    expect(forwarded({ 'Delivered-To': 'events+ab@thesciclub.com' })).toEqual({ tag: 'ab' });
    expect(forwarded({ 'X-Original-To': 'events@thesciclub.com' })).toEqual({ tag: null });
    // The short code wins over the bare address, wherever each is.
    expect(
      forwarded({ to: 'events@thesciclub.com', 'x-original-to': 'events+ncs@thesciclub.com' }),
    ).toEqual({ tag: 'ncs' });
    // The inbox alone is not an event address, nor a quoted name that looks like one.
    expect(forwarded({})).toBeNull();
    expect(forwarded({ to: '"events@thesciclub.com" <hello@thesciclub.com>' })).toBeNull();
  });

  it('reads the bare sender', () => {
    expect(bareAddress('NorCal SCI <Rep@NorCalSCI.org>')).toBe('rep@norcalsci.org');
  });
});

describe('the calendar in a whole email', () => {
  it('decodes a base64 text/calendar part', () => {
    const raw = [
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain',
      '',
      'Hello',
      '--b',
      'Content-Type: text/calendar; charset="UTF-8"; method=REQUEST',
      'Content-Transfer-Encoding: base64',
      '',
      btoa(ICS),
      '--b--',
    ].join('\r\n');
    expect(calendarFromMime(raw)).toBe(ICS);
  });
});

describe('an invitation arriving', () => {
  it('a verified one is added, and the sender told with the link', async () => {
    const deps = fakeDeps({});
    const result = await handle(deps, webhook, await sign(webhook));
    expect(result).toEqual({ status: 200, outcome: 'added' });
    expect(deps.received).toEqual([
      { sender: 'rep@norcalsci.org', verified: true, tag: null, title: 'Friday Happy Hour' },
    ]);
    expect(deps.sent).toHaveLength(1);
    expect(deps.sent[0]).toMatchObject({
      to: 'rep@norcalsci.org',
      subject: 'Added to The SCI Club: Friday Happy Hour',
    });
    expect(deps.sent[0]?.text).toContain('https://thesciclub.com/events/e1');
  });

  it('one sent to invites@ directly is verified by its own DMARC', async () => {
    const deps = fakeDeps({
      email: {
        from: 'NorCal SCI <rep@norcalsci.org>',
        to: ['invites+ncs@events.thesciclub.com'],
        authentication: { dmarc: 'pass' },
        attachments: [{ id: 'att1', filename: 'invite.ics', content_type: 'text/calendar' }],
      },
    });
    expect((await handle(deps, webhook, await sign(webhook))).outcome).toBe('added');
    expect(deps.received[0]).toMatchObject({
      sender: 'rep@norcalsci.org',
      verified: true,
      tag: 'ncs',
    });
  });

  it('one that fails DMARC goes to the database as unverified', async () => {
    const deps = fakeDeps({
      email: {
        from: 'rep@norcalsci.org',
        to: ['events@thesciclub.com'],
        authentication: { dmarc: 'fail' },
        attachments: [{ id: 'att1', filename: 'invite.ics', content_type: 'text/calendar' }],
      },
      result: {
        outcome: 'held',
        reason: 'Not verified.',
        notify: ['rep@norcalsci.org', 'two@x.org'],
      },
    });
    await handle(deps, webhook, await sign(webhook));
    expect(deps.received[0]).toMatchObject({ verified: false });
    // The sender, and the other representative; not the sender twice.
    expect(deps.sent.map((m) => m.to)).toEqual(['rep@norcalsci.org', 'two@x.org']);
    expect(deps.sent[1]?.text).toContain('https://thesciclub.com/events/invites');
  });

  // The owner, 2026-11-17: "The SCI Club Weekly", changed for this and
  // following events. Its ending arrived with the new part, and taken first
  // would have deleted the dates the new part carries on.
  it('the part that now ends waits, so the part that carries on is taken first', async () => {
    const weekly = (uid: string, rule: string) =>
      ICS.replace('UID:abc@google.com', `UID:${uid}\r\nRRULE:${rule}`);
    const ending = fakeDeps({
      ics: weekly('abc@google.com', 'FREQ=WEEKLY;UNTIL=20261119T075959Z'),
    });
    await handle(ending, webhook, await sign(webhook));
    expect(ending.waited).toHaveLength(1);
    expect(ending.received).toHaveLength(1);

    const later = fakeDeps({ ics: weekly('abc_R20261120T230000@google.com', 'FREQ=WEEKLY') });
    await handle(later, webhook, await sign(webhook));
    expect(later.waited).toEqual([]);
    expect(later.received).toHaveLength(1);
  });

  it('says nothing to a stranger', async () => {
    const deps = fakeDeps({ result: { outcome: 'ignored', reason: 'Not from a member.' } });
    await handle(deps, webhook, await sign(webhook));
    expect(deps.sent).toHaveLength(0);
  });

  it('leaves mail to other addresses alone', async () => {
    const deps = fakeDeps({ email: { from: 'a@b.c', to: ['hello@thesciclub.com'] } });
    expect((await handle(deps, webhook, await sign(webhook))).outcome).toBe(
      'not for invites@ or events@',
    );
    expect(deps.received).toHaveLength(0);
  });
});

/** As Resend shows it after Zoho's hop: delivered to the inbox, meant for events@. */
function forwarded(
  o: Partial<ReceivedEmail> & { headers?: Record<string, string> },
): ReceivedEmail {
  return {
    from: 'NorCal SCI <rep@norcalsci.org>',
    to: [INBOX],
    received_for: [INBOX],
    authentication: { spf: 'gray', dkim: 'pass', dmarc: 'pass' },
    attachments: [{ id: 'att1', filename: 'invite.ics', content_type: 'text/calendar' }],
    ...o,
    headers: { to: 'events@thesciclub.com', ...o.headers },
  };
}

describe('what the sender is told', () => {
  const invite = (over: Partial<InviteEvent>): InviteEvent => {
    const read = readInvite(ICS);
    if (!read) throw new Error('The test invitation cannot be read.');
    return { ...read, ...over };
  };
  const told = (result: ReceiveResult, over: Partial<InviteEvent> = {}) =>
    repliesFor(result, invite(over), 'rep@norcalsci.org', 'https://thesciclub.com');
  const updated: ReceiveResult = { outcome: 'updated', event: 'e1', organization: 'NorCal SCI' };

  it('an update names the meeting link the club now holds', () => {
    const url = 'https://meet.google.com/abc-defg-hij';
    const [mail] = told(updated, { url });
    expect(mail?.subject).toBe('Updated in The SCI Club: Friday Happy Hour');
    expect(mail?.text).toContain(`Meeting link: ${url}`);
  });

  it('another page is only a link', () => {
    const url = 'https://example.org/picnic';
    expect(told(updated, { url })[0]?.text).toContain(`\nLink: ${url}`);
  });

  it('says when nothing came with it, but not for an event with a place', () => {
    const missing = 'No place or meeting link came with this invitation.';
    expect(told(updated, { url: null, location: '' })[0]?.text).toContain(missing);
    expect(told(updated, { url: null, location: 'Lakeside Park' })[0]?.text).not.toContain(missing);
  });

  it('says to send a change to all guests', () => {
    expect(told(updated)[0]?.text).toContain('choose all guests');
  });

  // The owner, 2026-11-05 (20261105120000).
  it('says when it joined the event already in the club, and that cancelling leaves it', () => {
    const text = told({ ...updated, outcome: 'added', joined: true })[0]?.text ?? '';
    expect(text).toContain('the invitation joined that event');
    expect(text).toContain('cancelling the invitation leaves it');
    expect(text).not.toContain('cancelling it takes the event off');
  });

  it('a cancelled one that joined says the event stays, and where to delete it', () => {
    const [mail] = told({ outcome: 'cancelled', kept: true, event: 'e1' });
    expect(mail?.subject).toBe('Still on The SCI Club: Friday Happy Hour');
    expect(mail?.text).toContain('https://thesciclub.com/events/e1');
    expect(told({ outcome: 'cancelled' })[0]?.subject).toBe(
      'Taken off The SCI Club: Friday Happy Hour',
    );
  });

  it('a change to one date that was not copied is said, not dropped, with why', () => {
    const reason =
      "A change to one date of a repeating event was not copied, because the event is not on the club's calendar.";
    const [mail] = told({ outcome: 'ignored', reason });
    expect(mail?.subject).toBe('Not copied to The SCI Club: Friday Happy Hour');
    expect(mail?.text).toBe(
      "A change to one date of Friday Happy Hour was not copied, because the event is not on the club's calendar.",
    );
  });

  it('nothing to a stranger, even about one date', () => {
    expect(
      told({ outcome: 'ignored', reason: 'Not from a member.' }, { recurrenceId: 'x' }),
    ).toEqual([]);
  });
});

describe('the sender, after Zoho forwards it', () => {
  it('trusts DMARC only for an original From', () => {
    expect(senderOf(forwarded({}))).toEqual({ address: 'rep@norcalsci.org', verified: true });
    expect(senderOf(forwarded({ authentication: { dmarc: 'fail' } }))).toEqual({
      address: 'rep@norcalsci.org',
      verified: false,
    });
    expect(senderOf(forwarded({ authentication: { dmarc: 'gray' } }))?.verified).toBe(false);
    expect(senderOf(forwarded({ authentication: null }))?.verified).toBe(false);
  });

  it('when From was rewritten, takes the original, never verified', () => {
    const rewritten = { from: 'NorCal SCI via Events <events@thesciclub.com>' };
    expect(
      senderOf(
        forwarded({ ...rewritten, headers: { 'X-Original-From': 'Rep <rep@norcalsci.org>' } }),
      ),
    ).toEqual({ address: 'rep@norcalsci.org', verified: false });
    expect(senderOf(forwarded({ ...rewritten, reply_to: ['rep@norcalsci.org'] }))).toEqual({
      address: 'rep@norcalsci.org',
      verified: false,
    });
    expect(
      senderOf(
        forwarded({
          from: 'Zoho <forward@zohomail.com>',
          headers: { 'reply-to': 'rep@norcalsci.org' },
        }),
      ),
    ).toEqual({ address: 'rep@norcalsci.org', verified: false });
  });

  it('never takes the club’s own domain, or the forwarder’s, as the sender', () => {
    for (const from of [
      'alfred@thesciclub.com',
      'The SCI Club <events@thesciclub.com>',
      'inbox@events.thesciclub.com',
      'noreply@zohomail.com',
      'mailer-daemon@zoho.com',
    ]) {
      expect(senderOf(forwarded({ from }))).toBeNull();
      // Nor as the "original" behind one.
      expect(senderOf(forwarded({ from, reply_to: ['hello@thesciclub.com'] }))).toBeNull();
      expect(
        senderOf(forwarded({ from, headers: { 'x-original-from': 'support@thesciclub.com' } })),
      ).toBeNull();
    }
    // Somebody else's domain that merely ends the same way is somebody else.
    expect(senderOf(forwarded({ from: 'rep@notthesciclub.com' }))?.address).toBe(
      'rep@notthesciclub.com',
    );
  });
});

describe('an invitation Zoho forwarded', () => {
  it('with From kept and DMARC passing, is added', async () => {
    const deps = fakeDeps({ email: forwarded({}) });
    expect(await handle(deps, webhook, await sign(webhook))).toEqual({
      status: 200,
      outcome: 'added',
    });
    expect(deps.received).toEqual([
      { sender: 'rep@norcalsci.org', verified: true, tag: null, title: 'Friday Happy Hour' },
    ]);
    expect(deps.sent.map((m) => m.to)).toEqual(['rep@norcalsci.org']);
  });

  it('with DMARC failing, goes to the database unverified', async () => {
    const deps = fakeDeps({
      email: forwarded({ authentication: { dmarc: 'fail' } }),
      result: { outcome: 'held', reason: 'Not verified.' },
    });
    expect((await handle(deps, webhook, await sign(webhook))).outcome).toBe('held');
    expect(deps.received[0]).toMatchObject({ sender: 'rep@norcalsci.org', verified: false });
  });

  it('with From rewritten, goes to the database as the original sender, unverified', async () => {
    const deps = fakeDeps({
      email: forwarded({
        from: 'events@thesciclub.com',
        headers: { 'x-original-from': 'rep@norcalsci.org' },
      }),
      result: { outcome: 'held', reason: 'Not verified.' },
    });
    await handle(deps, webhook, await sign(webhook));
    expect(deps.received[0]).toMatchObject({ sender: 'rep@norcalsci.org', verified: false });
  });

  it('from the club’s own domain, is ignored even with DMARC passing', async () => {
    const deps = fakeDeps({ email: forwarded({ from: 'Alfred <alfred@thesciclub.com>' }) });
    expect(await handle(deps, webhook, await sign(webhook))).toEqual({
      status: 200,
      outcome: 'from the club or its forwarder',
    });
    expect(deps.received).toHaveLength(0);
    expect(deps.sent).toHaveLength(0);
  });

  it('keeps the short code it was sent to', async () => {
    const deps = fakeDeps({
      email: forwarded({ headers: { to: 'NorCal SCI Events <events+NCS@thesciclub.com>' } }),
    });
    await handle(deps, webhook, await sign(webhook));
    expect(deps.received[0]).toMatchObject({ tag: 'ncs', verified: true });
  });

  it('meant for another of the club’s addresses, is left alone', async () => {
    const deps = fakeDeps({ email: forwarded({ headers: { to: 'hello@thesciclub.com' } }) });
    expect((await handle(deps, webhook, await sign(webhook))).outcome).toBe(
      'not for invites@ or events@',
    );
    expect(deps.received).toHaveLength(0);
    expect(deps.sent).toHaveLength(0);
  });
});

describe('Zoho’s forwarding confirmation', () => {
  // Sent to the inbox when the owner sets up forwarding; read in Resend.
  const confirmation: ReceivedEmail = {
    from: 'Zoho Mail <noreply@zohomail.com>',
    to: [INBOX],
    received_for: [INBOX],
    subject: 'Confirm email forwarding from alfred@thesciclub.com',
    authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
    headers: { to: INBOX },
    attachments: [],
    raw: { download_url: 'https://example.resend.com/raw/1' },
  };

  function watched(email: ReceivedEmail) {
    const deps = fakeDeps({ email });
    let read = 0;
    deps.fetchAttachment = () => {
      read += 1;
      return Promise.resolve(null);
    };
    deps.fetchText = () => {
      read += 1;
      return Promise.resolve('Your confirmation code is 123456');
    };
    return { deps, read: () => read };
  }

  it('is answered 200 and left alone: nothing read, kept or sent', async () => {
    const { deps, read } = watched(confirmation);
    expect(await handle(deps, webhook, await sign(webhook))).toEqual({
      status: 200,
      outcome: 'not for invites@ or events@',
    });
    expect(read()).toBe(0);
    expect(deps.received).toHaveLength(0);
    expect(deps.sent).toHaveLength(0);
  });

  it('is left alone even if Zoho addresses it to events@', async () => {
    const { deps, read } = watched({ ...confirmation, headers: { to: 'events@thesciclub.com' } });
    expect(await handle(deps, webhook, await sign(webhook))).toEqual({
      status: 200,
      outcome: 'from the club or its forwarder',
    });
    expect(read()).toBe(0);
    expect(deps.received).toHaveLength(0);
    expect(deps.sent).toHaveLength(0);
  });
});
