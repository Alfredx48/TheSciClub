/**
 * push-notify: the sender. Piece 4 of notifications (HANDOFF.md).
 *
 * Called through pg_net by `push_notify_send` — from the triggers, and from
 * the daily cron — with `{ event, key }`: what happened and which row. It asks
 * the database who is owed a notification and what it may say (`push_owed`),
 * words each one
 * (compose.ts), and sends it: to a browser through its push service
 * (webpush.ts), to the store app's iPhones through Apple (apns.ts). A device
 * the service calls gone (404 or 410; Apple's BadDeviceToken too) is
 * forgotten (`push_forget`) — otherwise the table fills with phones that
 * were wiped. Android uses FCM.
 *
 * Deployed with `verify_jwt = false` (supabase/config.toml): the caller is
 * the database, not a member, and carries the vault's `push_notify_secret`
 * instead of a JWT. This function never holds that secret; it passes on what
 * it was sent and the database says yes or no. So the public URL can be
 * called by anybody and does nothing for them.
 *
 * Secrets (`pnpm exec supabase secrets set`): VAPID_PUBLIC_KEY,
 * VAPID_PRIVATE_KEY, and optionally VAPID_SUBJECT; for the app, APNS_KEY_ID,
 * APNS_TEAM_ID, APNS_BUNDLE_ID and APNS_KEY_P8 (the .p8, base64). Without the
 * four, iPhones in the app are skipped and browsers still sent to.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { sendTrackedEmail } from '../_shared/email-clicks.ts';
import { fromWithName, signedPhotoUrl } from '../_shared/event-invite-email.ts';
import { apnsDevice, apnsGone, apnsKeys, sendApns } from './apns.ts';
import { combineOrgEvents, compose, type Owed, type PushMessage } from './compose.ts';
import { type DueChange, eventChangeEmail } from './event-change-email.ts';
import { EVENTS } from './events.ts';
import { fcmDevice, fcmSender } from './fcm.ts';
import { type DueInvite, memberInviteEmail } from './invite-email.ts';
import { type DueNotifications, notificationEmail } from './notification-email.ts';
import { type DueText, notificationText } from './notification-text.ts';
import { type DueEmail, reminderEmail } from './reminder-email.ts';
import { type DueWaiting, waitingEmail } from './waiting-email.ts';
import { sendPush } from './webpush.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const VAPID = {
  publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
  privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
};
const WEB_PUSH_CONFIGURED = Boolean(VAPID.publicKey && VAPID.privateKey);
// How a push service reaches us about abuse. A site URL rather than
// somebody's inbox.
const SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'https://thesciclub.netlify.app';
const APNS = apnsKeys((name) => Deno.env.get(name));
const FCM = configuredFcm();

function configuredFcm(): ReturnType<typeof fcmSender> | null {
  const secret = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
  if (!secret) return null;
  try {
    return fcmSender(secret);
  } catch {
    console.error('push-notify: invalid FCM service account configuration');
    return null;
  }
}
// The day-before email (20261028980000): Resend, as send-invite, from the
// same address. Without them the daily run sends pushes only.
/** How long a message's push waits before asking who is still owed it. */
const MESSAGE_WAIT_MS = 3000;
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const EMAIL_FROM = Deno.env.get('INVITE_FROM') ?? '';
/** Texts (20261215100000): the account claim-number uses, and the Messaging Service that sends. */
const TWILIO_ACCOUNT_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_AUTH_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TWILIO_MESSAGING_SERVICE = Deno.env.get('TWILIO_MESSAGING_SERVICE_SID') ?? '';
/** Twilio's answer for a number that replied STOP. */
const TWILIO_UNSUBSCRIBED = 21610;

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type Delivery = 'sent' | 'gone' | 'failed' | 'skipped';

/** Which service a device is on, for the log; never the device itself. */
function service(endpoint: string): string {
  const app = apnsDevice(endpoint);
  if (app) return `apns ${app.environment}`;
  if (fcmDevice(endpoint)) return 'fcm';
  try {
    return new URL(endpoint).host;
  } catch {
    return 'unknown';
  }
}

/** One message to one device, by the service it is on, and why it failed if it did. */
async function deliver(
  row: Owed,
  message: PushMessage,
): Promise<{ outcome: Delivery; reason?: string }> {
  const app = apnsDevice(row.endpoint);
  if (app) {
    if (!APNS) return { outcome: 'skipped', reason: 'APNs keys not set' };
    const result = await sendApns(app, message, APNS);
    if (apnsGone(result)) return { outcome: 'gone', reason: `Apple: ${String(result.reason)}` };
    if (result.status !== 200) {
      console.error('push-notify: Apple said', result.status, result.reason, app.environment);
      return {
        outcome: 'failed',
        reason: `Apple ${String(result.status)}: ${String(result.reason)}`,
      };
    }
    return { outcome: 'sent' };
  }
  const android = fcmDevice(row.endpoint);
  if (android) {
    if (!FCM) return { outcome: 'skipped', reason: 'FCM credentials not set' };
    try {
      const result = await FCM(android, message);
      if (result.unregistered) return { outcome: 'gone', reason: 'Device unregistered' };
      if (result.status === 200) return { outcome: 'sent' };
      console.error('push-notify: FCM said', result.status);
      return { outcome: 'failed', reason: `FCM answered ${String(result.status)}` };
    } catch {
      console.error('push-notify: FCM request failed');
      return { outcome: 'failed', reason: 'FCM request failed' };
    }
  }
  if (!row.endpoint.startsWith('https://') || !row.p256dh || !row.auth) {
    return { outcome: 'failed', reason: 'not a push address' };
  }
  if (!WEB_PUSH_CONFIGURED) return { outcome: 'skipped', reason: 'VAPID keys not set' };
  const status = await sendPush(
    { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
    JSON.stringify(message),
    VAPID,
    SUBJECT,
  );
  if (status === 404 || status === 410)
    return { outcome: 'gone', reason: `answered ${String(status)}` };
  if (status >= 400) {
    // The endpoint's host names the service; the path is the device.
    console.error('push-notify: push service said', status, service(row.endpoint));
    return { outcome: 'failed', reason: `answered ${String(status)}` };
  }
  return { outcome: 'sent' };
}

/** A PostgREST rpc as the service role. A new-format key goes as `apikey` only. */
function rpc(name: string, args: Record<string, unknown>): Promise<Response> {
  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    'Content-Type': 'application/json',
  };
  if (!SERVICE_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${SERVICE_KEY}`;
  return fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
  });
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!WEB_PUSH_CONFIGURED && !FCM) {
    console.error('push-notify: VAPID keys and FCM credentials are not set');
    return reply(500, { error: 'not configured' });
  }

  const secret = request.headers.get('x-notify-secret') ?? '';
  let event: unknown;
  let key: unknown;
  try {
    ({ event, key } = (await request.json()) as { event?: unknown; key?: unknown });
  } catch {
    return reply(400, { error: 'not JSON' });
  }
  // The key's contents are the database's to check; it casts what it reads.
  if (typeof event !== 'string' || !EVENTS.has(event) || typeof key !== 'object' || key === null) {
    return reply(400, { error: 'expected { event, key }' });
  }

  // A member with the conversation open marks the message read within a
  // second; asked after that, push_owed no longer owes them this push.
  if (event === 'message') await new Promise((done) => setTimeout(done, MESSAGE_WAIT_MS));

  // The administrators' alerts (20261122090000): every administrator's devices.
  const owedResponse =
    event === 'admin_alert'
      ? await rpc('push_admin_alert_owed', { p_secret: secret, p_key: key })
      : await rpc('push_owed', { p_secret: secret, p_event: event, p_key: key });
  if (!owedResponse.ok) {
    // A wrong secret is 42501, which PostgREST answers with 401 or 403.
    const text = await owedResponse.text();
    if (owedResponse.status === 401 || owedResponse.status === 403) {
      return reply(401, { error: 'not the trigger' });
    }
    console.error('push-notify: push_owed failed', owedResponse.status, text);
    return reply(502, { error: 'could not read who is owed' });
  }
  const owed = combineOrgEvents((await owedResponse.json()) as Owed[]);

  const gone: string[] = [];
  let sent = 0;
  let skipped = 0;
  // What became of each, for Admin's deliveries (20261122090000). The kind
  // and the service, never the device: the endpoint only lets the database
  // add the device's kind and app version (20261123020000), and is not kept.
  // The tag lets a tap on the notification count against it (20261209120000).
  const outcomes: {
    kind: string;
    tag: string;
    outcome: string;
    reason?: string;
    service: string;
    endpoint: string;
  }[] = [];
  await Promise.all(
    owed.map(async (row) => {
      const message = compose(row);
      if (!message) return;
      try {
        const { outcome: delivery, reason } = await deliver(row, message);
        outcomes.push({
          kind: row.kind,
          tag: message.tag,
          outcome: delivery,
          service: service(row.endpoint),
          endpoint: row.endpoint,
          ...(reason ? { reason } : {}),
        });
        if (delivery === 'gone') {
          // Worth a line: a device forgotten by mistake is a member who
          // silently stops being told anything.
          console.log(
            'push-notify: forgetting a device the service called gone',
            service(row.endpoint),
          );
          gone.push(row.endpoint);
        } else if (delivery === 'sent') sent++;
        else if (delivery === 'skipped') skipped++;
      } catch (e) {
        console.error('push-notify: send failed', service(row.endpoint), e);
        outcomes.push({
          kind: row.kind,
          tag: message.tag,
          outcome: 'failed',
          reason: String(e).slice(0, 200),
          service: service(row.endpoint),
          endpoint: row.endpoint,
        });
      }
    }),
  );
  if (outcomes.length > 0) {
    const logged = await rpc('log_push_deliveries', { p_secret: secret, p_rows: outcomes });
    // A database without it yet (before 20261122090000) answers 404: nothing lost but the note.
    if (!logged.ok && logged.status !== 404)
      console.error('push-notify: log_push_deliveries failed', logged.status, await logged.text());
  }

  if (skipped > 0) {
    console.log('push-notify: APNs secrets are not set; skipped', skipped, 'iPhone(s) in the app');
  }

  if (gone.length > 0) {
    const forgot = await rpc('push_forget', { p_secret: secret, p_endpoints: gone });
    if (!forgot.ok)
      console.error('push-notify: push_forget failed', forgot.status, await forgot.text());
  }

  const emailed =
    event === 'daily' || event === 'day_before'
      ? await emailReminders(secret, key)
      : event === 'event_notice'
        ? await emailInvites(secret, key)
        : event === 'waiting'
          ? await emailWaiting(secret, key)
          : event === 'event_change_email'
            ? await emailEventChanges(secret, key)
            : event === 'notification_email'
              ? await emailNotifications(secret, key)
              : 0;
  const texted = event === 'notification_email' ? await textNotifications(secret, key) : 0;

  return reply(200, { owed: owed.length, sent, skipped, forgotten: gone.length, emailed, texted });
});

/**
 * The day-ahead reminder by email, with its push: a timed event's 24 hours
 * before ('day_before'), an all-day event's in the daily run.
 * event_reminder_emails records and returns each one due, so a second run
 * sends nothing. One that Resend refuses is logged, not retried.
 */
async function emailReminders(secret: string, key: unknown): Promise<number> {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.log('push-notify: RESEND_API_KEY or INVITE_FROM is not set; no reminder emails');
    return 0;
  }
  const dueResponse = await rpc('event_reminder_emails', { p_secret: secret, p_key: key });
  if (!dueResponse.ok) {
    console.error(
      'push-notify: event_reminder_emails failed',
      dueResponse.status,
      await dueResponse.text(),
    );
    return 0;
  }
  const due = (await dueResponse.json()) as DueEmail[];
  let emailed = 0;
  for (const row of due) {
    const message = reminderEmail(row, SITE);
    try {
      const sendResponse = await sendTrackedEmail(tracking('reminder'), {
        from: EMAIL_FROM,
        ...message,
      });
      if (sendResponse.ok) emailed++;
      else console.error('push-notify: a reminder email was refused', sendResponse.status);
    } catch (e) {
      console.error('push-notify: a reminder email failed', e);
    }
  }
  return emailed;
}

const SITE = Deno.env.get('SITE_URL') ?? 'https://thesciclub.com';

/** Each email's links carry its own code, and the send is kept (20261203110000). */
function tracking(kind: string) {
  return {
    apiKey: RESEND_API_KEY,
    supabaseUrl: SUPABASE_URL,
    serviceKey: SERVICE_KEY,
    site: SITE,
    kind,
  };
}

/**
 * What has waited a day on a member (20261119100000), hourly in the day:
 * waiting_emails records and returns each member owed one, so a second run
 * sends nothing. One that Resend refuses is logged, not retried.
 */
async function emailWaiting(secret: string, key: unknown): Promise<number> {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.log('push-notify: RESEND_API_KEY or INVITE_FROM is not set; no waiting emails');
    return 0;
  }
  const dueResponse = await rpc('waiting_emails', { p_secret: secret, p_key: key });
  if (!dueResponse.ok) {
    console.error(
      'push-notify: waiting_emails failed',
      dueResponse.status,
      await dueResponse.text(),
    );
    return 0;
  }
  const due = (await dueResponse.json()) as DueWaiting[];
  let emailed = 0;
  for (const row of due) {
    if (row.items.length === 0) continue;
    const message = waitingEmail(row, SITE);
    try {
      const sendResponse = await sendTrackedEmail(tracking('waiting'), {
        from: EMAIL_FROM,
        ...message,
      });
      if (sendResponse.ok) emailed++;
      else console.error('push-notify: a waiting email was refused', sendResponse.status);
    } catch (e) {
      console.error('push-notify: a waiting email failed', e);
    }
  }
  return emailed;
}

/**
 * A member's notifications by email (20261202160000), every five minutes:
 * right away while no device can notify them, and the morning roundup.
 * notification_emails records and returns each one due, so a second run
 * sends nothing. One that Resend refuses is logged, not retried.
 */
async function emailNotifications(secret: string, key: unknown): Promise<number> {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.log('push-notify: RESEND_API_KEY or INVITE_FROM is not set; no notification emails');
    return 0;
  }
  const dueResponse = await rpc('notification_emails', { p_secret: secret, p_key: key });
  if (!dueResponse.ok) {
    console.error(
      'push-notify: notification_emails failed',
      dueResponse.status,
      await dueResponse.text(),
    );
    return 0;
  }
  const due = (await dueResponse.json()) as DueNotifications[];
  let emailed = 0;
  for (const row of due) {
    if (row.items.length === 0) continue;
    const message = notificationEmail(row, SITE);
    try {
      const sendResponse = await sendTrackedEmail(
        tracking(row.which === 'roundup' ? 'roundup' : 'notification'),
        {
          from: EMAIL_FROM,
          ...message,
        },
      );
      if (sendResponse.ok) emailed++;
      else console.error('push-notify: a notification email was refused', sendResponse.status);
    } catch (e) {
      console.error('push-notify: a notification email failed', e);
    }
  }
  return emailed;
}

/**
 * A member's notifications by text (20261215100000), for a member the club
 * cannot email who said yes to texts, on the emails' rules and run.
 * notification_texts records and returns each one due, so it is not asked
 * while texts cannot be sent. One Twilio refuses is logged, not retried; a
 * number that replied STOP is marked stopped.
 */
async function textNotifications(secret: string, key: unknown): Promise<number> {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_MESSAGING_SERVICE) {
    console.log('push-notify: Twilio messaging is not set; no notification texts');
    return 0;
  }
  const dueResponse = await rpc('notification_texts', { p_secret: secret, p_key: key });
  if (!dueResponse.ok) {
    console.error(
      'push-notify: notification_texts failed',
      dueResponse.status,
      await dueResponse.text(),
    );
    return 0;
  }
  const due = (await dueResponse.json()) as DueText[];
  let texted = 0;
  for (const row of due) {
    if (row.items.length === 0 || !row.phone) continue;
    try {
      const sent = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            MessagingServiceSid: TWILIO_MESSAGING_SERVICE,
            To: row.phone,
            Body: notificationText(row, SITE),
          }),
        },
      );
      if (sent.ok) {
        texted++;
        continue;
      }
      const answer = (await sent.json().catch(() => null)) as { code?: number } | null;
      if (answer?.code === TWILIO_UNSUBSCRIBED) {
        await rpc('sms_stopped', { p_secret: secret, p_phone: row.phone });
      } else {
        console.error('push-notify: a notification text was refused', sent.status, answer?.code);
      }
    } catch (e) {
      console.error('push-notify: a notification text failed', e);
    }
  }
  return texted;
}

/**
 * An event's change, to the guests outside the club who answered it
 * (20261202120000), ten quiet minutes after it: event_change_emails records
 * each one it returns, so a second run sends nothing. One that Resend
 * refuses is logged, not retried.
 */
async function emailEventChanges(secret: string, key: unknown): Promise<number> {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.log('push-notify: RESEND_API_KEY or INVITE_FROM is not set; no event change emails');
    return 0;
  }
  const dueResponse = await rpc('event_change_emails', { p_secret: secret, p_key: key });
  if (!dueResponse.ok) {
    console.error(
      'push-notify: event_change_emails failed',
      dueResponse.status,
      await dueResponse.text(),
    );
    return 0;
  }
  const due = (await dueResponse.json()) as DueChange[];
  let emailed = 0;
  for (const row of due) {
    const message = eventChangeEmail(row, SITE);
    try {
      const sendResponse = await sendTrackedEmail(tracking('event_change'), {
        from: EMAIL_FROM,
        ...message,
      });
      if (sendResponse.ok) emailed++;
      else console.error('push-notify: an event change email was refused', sendResponse.status);
    } catch (e) {
      console.error('push-notify: an event change email failed', e);
    }
  }
  return emailed;
}

/**
 * Members invited by name to an invite-only event, emailed the event with
 * Going, Maybe and Can't go (20261114070000), once each: event_invite_emails
 * records each one it returns. One that Resend refuses is logged, not retried.
 */
async function emailInvites(secret: string, key: unknown): Promise<number> {
  if (!RESEND_API_KEY || !EMAIL_FROM) {
    console.log('push-notify: RESEND_API_KEY or INVITE_FROM is not set; no invite emails');
    return 0;
  }
  const dueResponse = await rpc('event_invite_emails', { p_secret: secret, p_key: key });
  if (!dueResponse.ok) {
    console.error(
      'push-notify: event_invite_emails failed',
      dueResponse.status,
      await dueResponse.text(),
    );
    return 0;
  }
  const due = (await dueResponse.json()) as DueInvite[];
  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    'Content-Type': 'application/json',
  };
  if (!SERVICE_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${SERVICE_KEY}`;
  // One picture for the event, signed once.
  const pictures = new Map<string, Promise<string | null>>();
  let emailed = 0;
  for (const row of due) {
    try {
      if (row.photo_path && !pictures.has(row.photo_path)) {
        pictures.set(row.photo_path, signedPhotoUrl(SUPABASE_URL, headers, row.photo_path));
      }
      const imageUrl = row.photo_path ? ((await pictures.get(row.photo_path)) ?? null) : null;
      const message = memberInviteEmail(row, SITE, imageUrl);
      const sendResponse = await sendTrackedEmail(tracking('member_event_invite'), {
        from: fromWithName(EMAIL_FROM, message.senderName),
        to: [row.email],
        subject: message.subject,
        text: message.text,
        html: message.html,
        headers: message.headers,
      });
      if (sendResponse.ok) emailed++;
      else console.error('push-notify: an invite email was refused', sendResponse.status);
    } catch (e) {
      console.error('push-notify: an invite email failed', e);
    }
  }
  return emailed;
}
