import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { Webhook } from 'standardwebhooks';
import { deliver, emailLogin } from './email.js';

const tester = {
  id: 'tester',
  firstName: 'A & B',
  alias: 'alias@example.invalid',
  address: 'approved@example.invalid',
};
const env = {
  STAGING_IDS: '["tester"]',
  STAGING_TESTERS: JSON.stringify([tester]),
  MAIL_HOOK_SECRET: `v1,whsec_${randomBytes(32).toString('base64')}`,
  STAGING_RESEND_KEY: 'dummy',
  VITE_SUPABASE_URL: 'https://example.invalid',
};
const origin = 'https://staging.thesciclub.com';
test('only a signed sign-in event for the approved ID and alias can send to the fixed address', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    sent.push(JSON.parse(init.body));
    return Response.json({});
  });
  const signer = new Webhook(env.MAIL_HOOK_SECRET.slice(3));
  async function send(id, email, action = 'magiclink', valid = true, settings = env) {
    const now = new Date();
    const body = JSON.stringify({
      user: { id, email, user_metadata: { first_name: 'Example' } },
      email_data: {
        email_action_type: action,
        token: '012345',
        token_hash: 'a'.repeat(64),
        redirect_to: `${origin}/join?confirmed=1`,
      },
    });
    const headers = {
      'webhook-id': 'test',
      'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
      'webhook-signature': valid ? signer.sign('test', now, body) : 'invalid',
    };
    return (await deliver(new Request(origin, { method: 'POST', body, headers }), settings)).status;
  }
  assert.equal(await send(tester.id, tester.alias, 'magiclink', false), 403);
  assert.equal(await send(tester.id, tester.alias, 'recovery'), 403);
  assert.equal(await send('other', tester.alias), 403);
  assert.equal(await send(tester.id, 'other@example.invalid'), 403);
  assert.equal(await send(tester.id, tester.alias), 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, [tester.address]);
  assert.equal(sent[0].html, undefined);
  assert.match(sent[0].text, /^Hi A & B, your staging sign-in code is 012345/);
  const extra = {
    id: 'new',
    owner: tester.id,
    address: 'new@example.invalid',
    alias: 'alias2@example.invalid',
  };
  const config = {
    ...env,
    STAGING_IDS: JSON.stringify([tester.id, extra.id]),
    STAGING_TESTERS: JSON.stringify([tester, extra]),
  };
  assert.equal(await send(extra.id, extra.alias, 'magiclink', true, config), 200);
  assert.deepEqual(sent[1].to, [tester.address]);
  assert.match(sent[1].html, /Tap to confirm/);
  assert.ok(sent[1].html.includes(`${origin}/auth/confirm.html`));
  assert.ok(!sent[1].html.includes('https://thesciclub.com/'));
  {
    const { html } = sent[1];
    const text = html.replace(/<[^>]+>/g, '');
    assert.match(text, /verification code is 012345/);
    assert.match(
      html,
      /Hi A &amp; B, your verification code is 012345\. Use it to confirm your email\./,
    );
    const visible = html.replace(/<div aria-hidden="true".*?<\/div>/s, '');
    assert.equal(visible.match(/012345/g)?.length, 1);
  }
  assert.equal(await send(extra.id, tester.alias, 'magiclink', true, config), 403);
  const unnamed = {
    ...config,
    STAGING_TESTERS: JSON.stringify([{ ...tester, firstName: null }, extra]),
  };
  assert.equal(await send(tester.id, tester.alias, 'magiclink', true, unnamed), 200);
  assert.match(sent[2].text, /^Hi Example, your staging sign-in code/);
  assert.equal(await send(extra.id, extra.alias, 'magiclink', true, unnamed), 200);
  assert.match(sent[3].html, />Your verification code is 012345/);
  assert.ok(!sent[3].html.includes('Hi Example'));
});
test('unknown requests look the same and do not reach Auth', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({});
  });
  const work = [];
  const ask = async (email) =>
    emailLogin(
      new Request(origin, {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      }),
      env,
      false,
      null,
      { waitUntil: (p) => work.push(p) },
    );
  const a = await ask('unknown@example.invalid'),
    b = await ask(tester.address);
  await Promise.all(work);
  assert.equal(a.status, b.status);
  assert.equal(await a.text(), await b.text());
  assert.deepEqual(calls, [{ email: tester.alias, create_user: false }]);
});
