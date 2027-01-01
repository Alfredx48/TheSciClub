import {
  TRIAL_MAX_BATCH_BYTES,
  TRIAL_MAX_REPLAY_BYTES,
  type TrialContext,
  type TrialFlags,
} from '../src/lib/trial-contract.ts';
import { type BudgetBinding, reserve } from './trial-budget.ts';
import {
  type AnalyticsSite,
  captureEvent,
  testsSite,
  tipsKey,
  variantKey,
} from './trial-capture.ts';
import {
  accountConsent,
  ConsentUnavailable,
  consentAllows,
  consentDisclosure,
  parseConsent,
} from './trial-consent.ts';
import {
  authorizedTrialId,
  type IdentitySettings,
  memberProof,
  trialIdentity,
  verifiedMember,
} from './trial-identity.ts';
import { captureReplay } from './trial-replay.ts';
import { trialScripts } from './trial-scripts.ts';
import { validTrialBatch, validTrialContext, validTrialReplay } from './trial-validation.ts';

export interface TrialEnv extends IdentitySettings {
  TRIAL_ENABLED?: string;
  TRIAL_REPLAY?: string;
  TRIAL_RECORDERS?: string;
  TRIAL_NATIVE?: string;
  TRIAL_BUDGET?: BudgetBinding;
  /** The test site's: one object per member (trial-consent.ts). */
  TRIAL_CONSENT?: BudgetBinding;
  TRIAL_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  POSTHOG_PROJECT_TOKEN?: string;
  TRIAL_SURVEY_ID?: string;
  TRIAL_QUESTION_ID?: string;
  TRIAL_TESTERS?: string;
}

/** One of the two sites, and what its gateway may do. */
export interface GatewaySite extends AnalyticsSite {
  /** The gateway's own addresses. Asked for at any other, it answers 404. */
  addresses: readonly string[];
  /** The test site's flag, experiment and survey, and its store-app builds. */
  trialTools: boolean;
  /** Members choose once for their account, and nothing of theirs is sent on without it. */
  accountConsent: boolean;
  /** Whether a visit is the club's own testing, from whether its member is listed. */
  qa(listed: boolean): boolean;
}
// The Pages proxy rewrites the host but keeps the browser origin.
export const testAnalyticsAddresses = [
  `https://${testsSite.host}`,
  'https://thesciclub-tests.sciclub.workers.dev',
];
const tests: GatewaySite = {
  ...testsSite,
  addresses: testAnalyticsAddresses,
  trialTools: true,
  accountConsent: true,
  // Unknown visits, including all pre-login traffic, are QA by default.
  qa: (listed) => !listed,
};
const paths = ['/analytics/identity', '/analytics/flags', '/analytics/events', '/analytics/replay'];
const consentPath = '/analytics/consent';
const upstream = 'https://us.i.posthog.com';
const stopped: TrialFlags = {
  kill_switch: true,
  replay_allowed: false,
  flag: false,
  variant: null,
  survey: false,
};

async function boundedJson(request: Request, bytes: number): Promise<unknown> {
  if (!request.body || Number(request.headers.get('Content-Length')) > bytes) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let data = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes -= value.byteLength;
    if (bytes < 0) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    data += decoder.decode(value, { stream: true });
  }
  return JSON.parse(data + decoder.decode()) as unknown;
}

async function send(path: string, body: unknown): Promise<Response> {
  // Fresh request: no browser credentials, client headers or referrer.
  return fetch(upstream + path, {
    method: 'POST',
    // Workers support manual redirects. Treat every 3xx as a failure and never forward the payload.
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(2000),
  }).catch(() => new Response(null, { status: 502 }));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Approval to record is independent of which visits count in non-QA charts.
// The client must also have an active, separate replay opt-in.
function recorderAllowed(env: TrialEnv, id: string): boolean {
  return (
    env.TRIAL_REPLAY === '1' &&
    id.startsWith('m_') &&
    env.TRIAL_RECORDERS?.split(',').includes(id) === true
  );
}

async function evaluateFlags(token: string, id: string, survey: boolean): Promise<TrialFlags> {
  const result = await send('/flags/?v=2', {
    token,
    distinct_id: id,
    geoip_disable: true,
    flag_keys_to_evaluate: [tipsKey, variantKey],
    person_properties: { env: 'tests' },
  });
  if (!result.ok) return stopped;
  const data: unknown = await result.json().catch(() => null);
  if (
    !isObject(data) ||
    data.errorsWhileComputingFlags ||
    !isObject(data.flags) ||
    (Array.isArray(data.quotaLimited) && data.quotaLimited.length)
  )
    return stopped;
  const tip = data.flags[tipsKey],
    experiment = data.flags[variantKey];
  const variant = isObject(experiment) && experiment.enabled === true ? experiment.variant : null;
  return {
    kill_switch: false,
    replay_allowed: false,
    flag: isObject(tip) && tip.enabled === true,
    variant: variant === 'control' || variant === 'variant' ? variant : null,
    survey,
  };
}

// Handle only the explicit endpoints, at the site's own addresses.
export async function trialGateway(
  request: Request,
  env: TrialEnv,
  site: GatewaySite = tests,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const token = env.POSTHOG_PROJECT_TOKEN;
  const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
  const reply = (status: number) => new Response(null, { status, headers });
  const native =
    site.trialTools &&
    env.TRIAL_NATIVE === '1' &&
    (origin === 'capacitor://localhost' || origin === 'https://localhost');
  if (
    env.TRIAL_ENABLED !== '1' ||
    !token ||
    !origin ||
    (!native && origin !== `https://${site.host}`) ||
    !site.addresses.includes(url.origin) ||
    url.search ||
    !(paths.includes(url.pathname) || (site.accountConsent && url.pathname === consentPath))
  )
    return reply(404);
  headers.set('Access-Control-Allow-Origin', origin);
  if (request.method === 'OPTIONS') {
    headers.set('Access-Control-Allow-Methods', 'POST');
    headers.set(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Trial-Proof, X-Consent-Disclosure',
    );
    // Asked once in a while, not before every request: each one counts on the free plan.
    headers.set('Access-Control-Max-Age', '7200');
    return reply(204);
  }
  const optedOut = request.headers.get('Sec-GPC') === '1' || request.headers.get('DNT') === '1';
  if (
    request.method !== 'POST' ||
    // A browser that asks not to be tracked may still see and withdraw the account's choice.
    (optedOut && url.pathname !== consentPath) ||
    request.headers.get('Content-Type')?.split(';')[0]?.trim() !== 'application/json' ||
    request.headers.has('Content-Encoding')
  )
    return reply(403);
  const listed = (id: string) =>
    id.startsWith('m_') && env.TRIAL_TESTERS?.split(',').includes(id) === true;
  const fromHere = ({ platform }: TrialContext) =>
    site.trialTools || platform === 'web' || platform === 'pwa';
  const proof = request.headers.get('X-Trial-Proof');
  try {
    const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    if (!(await env.TRIAL_LIMITER?.limit({ key }))?.success) return reply(429);
    if (url.pathname === consentPath) {
      // Outside the analytics budget: a used-up day must not keep anybody from withdrawing.
      const member = await verifiedMember(request.headers.get('Authorization'), env);
      if (!member) return reply(401);
      const write = parseConsent(await boundedJson(request, 256));
      if (write === undefined) return reply(400);
      if (
        write?.choice === 'granted' &&
        (optedOut || request.headers.get('X-Consent-Disclosure') !== consentDisclosure)
      )
        return reply(403);
      const { stale, consent } = await accountConsent(env.TRIAL_CONSENT, member.id, write);
      return Response.json(consent, { status: stale ? 409 : 200, headers });
    }
    // Asked last, right before anything goes to PostHog.
    const allowed = async (id: string) =>
      !site.accountConsent || (await consentAllows(env.TRIAL_CONSENT, id, proof));
    if (url.pathname === '/analytics/identity') {
      if (!(await reserve(env.TRIAL_BUDGET, {}))) return reply(429);
      if (site.accountConsent) {
        const member = await verifiedMember(request.headers.get('Authorization'), env);
        if (!member) return reply(401);
        const { consent } = await accountConsent(env.TRIAL_CONSENT, member.id);
        if (consent.choice !== 'granted') return reply(403);
        return Response.json(await memberProof(member, env, consent.revision), { headers });
      }
      const id = await trialIdentity(request.headers.get('Authorization'), env);
      return id ? Response.json(id, { headers }) : reply(401);
    }
    if (request.headers.has('Authorization')) return reply(403);
    if (url.pathname === '/analytics/replay') {
      if (env.TRIAL_REPLAY !== '1') return reply(404);
      const replay = await boundedJson(request, TRIAL_MAX_REPLAY_BYTES);
      if (!validTrialReplay(replay, Date.now()) || !fromHere(replay)) return reply(400);
      if (
        !replay.distinct_id.startsWith('m_') ||
        !(await authorizedTrialId(replay.distinct_id, proof, env))
      )
        return reply(401);
      if (
        site.env !== 'tests' &&
        (replay.screen === '/organizations' ||
          replay.frames.some((f) => f.type === 2 && f.data.blocks.some((b) => b.label)))
      )
        return reply(400);
      if (!recorderAllowed(env, replay.distinct_id)) return reply(403);
      if (
        !(await reserve(env.TRIAL_BUDGET, native ? { nativeReplay: 1 } : { webReplay: 1 }, {
          member: replay.distinct_id,
          session: replay.session_id,
        }))
      )
        return reply(429);
      if (!(await allowed(replay.distinct_id))) return reply(403);
      if (!env.TRIAL_MEMBER_SECRET) return reply(403);
      const snapshot = await captureReplay(
        replay,
        token,
        site.qa(listed(replay.distinct_id)),
        env.TRIAL_MEMBER_SECRET,
        site,
      );
      const result = await send('/s/', [snapshot]);
      return reply(result.ok ? 204 : 502);
    }
    const data = await boundedJson(request, TRIAL_MAX_BATCH_BYTES);
    const survey =
      site.trialTools && env.TRIAL_SURVEY_ID && env.TRIAL_QUESTION_ID
        ? { id: env.TRIAL_SURVEY_ID, question: env.TRIAL_QUESTION_ID }
        : undefined;
    if (url.pathname === '/analytics/flags') {
      if (!validTrialContext(data, Date.now()) || !fromHere(data)) return reply(400);
      if (!(await authorizedTrialId(data.distinct_id, proof, env))) return reply(401);
      let flags = stopped;
      if (await reserve(env.TRIAL_BUDGET, site.trialTools ? { flags: 1 } : {})) {
        if (!(await allowed(data.distinct_id))) return reply(403);
        // Live has no flag, experiment or survey, so nothing is asked of PostHog.
        flags = site.trialTools
          ? await evaluateFlags(token, data.distinct_id, !!survey)
          : { ...stopped, kill_switch: false };
      }
      return Response.json(
        {
          ...flags,
          replay_allowed: !flags.kill_switch && recorderAllowed(env, data.distinct_id),
        },
        { headers },
      );
    }
    if (!validTrialBatch(data, Date.now())) return reply(400);
    if (
      !site.trialTools &&
      data.events.some(
        (e) => !fromHere(e) || e.event === '$feature_flag_called' || e.event === 'trial_survey',
      )
    )
      return reply(400);
    const first = data.events[0];
    if (!first || !(await authorizedTrialId(first.distinct_id, proof, env))) return reply(401);
    const qa = site.qa(listed(first.distinct_id));
    const scripts = new Set(trialScripts.split(','));
    const batch = data.events
      .map((e) => captureEvent(e, { qa, scripts, site, ...(survey ? { survey } : {}) }))
      .filter((e) => e !== null);
    if (!batch.length) return reply(204);
    if (
      !(await reserve(env.TRIAL_BUDGET, {
        events: batch.length,
        exceptions: batch.filter((e) => e.event === '$exception').length,
        surveys: batch.filter((e) => e.event === 'survey sent').length,
      }))
    )
      return reply(429);
    if (!(await allowed(first.distinct_id))) return reply(403);
    const sent = await send('/batch/', { api_key: token, batch });
    return reply(sent.ok ? 204 : 502);
  } catch (error) {
    return reply(error instanceof ConsentUnavailable ? 503 : 400);
  }
}
