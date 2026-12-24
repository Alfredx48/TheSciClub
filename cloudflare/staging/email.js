import { Webhook } from 'standardwebhooks';
import { render } from './render.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
const rejected = () =>
  Response.json(
    { error: { http_code: 403, message: 'Delivery disabled' } },
    { status: 403, headers },
  );
const accepted = () => Response.json({}, { headers });

export async function deliver(req, env) {
  if (req.method !== 'POST' || !env.MAIL_HOOK_SECRET || !env.STAGING_RESEND_KEY) return rejected();
  try {
    const { user, email_data: data } = new Webhook(env.MAIL_HOOK_SECRET.replace(/^v1,/, '')).verify(
      await req.text(),
      Object.fromEntries(req.headers),
    );
    const tester = JSON.parse(env.STAGING_TESTERS).find(
      (t) => t.id === user.id && t.alias === user.email,
    );
    if (
      !tester ||
      !JSON.parse(env.STAGING_IDS).includes(tester.id) ||
      data.email_action_type !== 'magiclink' ||
      !/^\d{6}$/.test(data.token)
    )
      return rejected();
    const join =
      tester.owner && data.redirect_to === 'https://staging.thesciclub.com/join?confirmed=1';
    const destination = join ? '/join?confirmed=1' : '/home';
    const recipient = tester.owner
      ? JSON.parse(env.STAGING_TESTERS).find((t) => t.id === tester.owner && !t.owner)
      : tester;
    if (!recipient || !JSON.parse(env.STAGING_IDS).includes(recipient.id)) return rejected();
    // An onboarding alias can have a different profile from the receiving tester.
    const metadata = tester.owner ? undefined : user.user_metadata;
    const first = [recipient.firstName, metadata?.first_name, metadata?.given_name]
      .find((value) => typeof value === 'string' && value.trim())
      ?.trim();
    const message = render({
      action: join ? 'signup' : 'magiclink',
      code: data.token,
      hash: data.token_hash,
      firstName: first,
      redirect: destination,
    });
    const greeting = first ? `Hi ${first}, your` : 'Your';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${env.STAGING_RESEND_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `staging-${req.headers.get('webhook-id')}`,
      },
      body: JSON.stringify({
        from: 'The SCI Club Staging <noreply@thesciclub.com>',
        to: [recipient.address],
        ...(join
          ? {
              ...message,
              text: `${greeting} staging verification code is ${data.token}. It expires in one hour. Enter it only at https://staging.thesciclub.com. If you didn't request it, ignore this email.`,
            }
          : {
              subject: 'Your SCI Club staging sign-in code',
              text: `${greeting} staging sign-in code is ${data.token}. It expires in one hour. Enter it only at https://staging.thesciclub.com. If you didn't request it, ignore this email.`,
            }),
      }),
    });
    return res.ok ? accepted() : new Response(null, { status: 502, headers });
  } catch {
    return rejected();
  }
}

export async function emailLogin(req, env, verify, valid, ctx) {
  const failed = () =>
    Response.json(
      { msg: 'Invalid or expired staging code', error_code: 'otp_expired' },
      { status: 401, headers },
    );
  if (
    req.method !== 'POST' ||
    req.headers.get('origin') !== 'https://staging.thesciclub.com' ||
    req.headers.get('content-type') !== 'application/json'
  )
    return failed();
  try {
    const body = await req.json();
    const { email, token, code = token } = body;
    const joining = body.data?.staging_join === true;
    const tester = JSON.parse(env.STAGING_TESTERS).find(
      (t) => t.address === email.trim().toLowerCase(),
    );
    const request = async () => {
      if (!tester || (joining && !tester.owner) || !JSON.parse(env.STAGING_IDS).includes(tester.id))
        return failed();
      const payload = verify
        ? { email: tester.alias, token: code, type: 'email' }
        : { email: tester.alias, create_user: false };
      const endpoint = new URL(verify ? '/auth/v1/verify' : '/auth/v1/otp', env.VITE_SUPABASE_URL);
      if (!verify)
        endpoint.searchParams.set(
          'redirect_to',
          joining
            ? 'https://staging.thesciclub.com/join?confirmed=1'
            : 'https://staging.thesciclub.com/home',
        );
      return fetch(endpoint.href, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          apikey: env.VITE_SUPABASE_ANON_KEY,
          'Content-Type': 'application/json',
          'X-Supabase-Api-Version': '2024-01-01',
        },
        body: JSON.stringify(payload),
      });
    };
    if (!verify) {
      if (!env.STAGING_RESEND_KEY) return new Response(null, { status: 503, headers });
      ctx.waitUntil(request().catch(() => null));
      return accepted();
    }
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return failed();
    const result = await request();
    if (!result.ok) return failed();
    const session = await result.json();
    if (session.user?.id !== tester.id || !(await valid(session.access_token, env)))
      return failed();
    return Response.json(session, { headers });
  } catch {
    return failed();
  }
}
