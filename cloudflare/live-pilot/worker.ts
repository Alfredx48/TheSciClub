/**
 * The live site's analytics pilot: a private Worker of its own, off unless
 * LIVE_ANALYTICS_ENABLED is 1. It has no public address: only the live site's Worker reaches it
 * (site.ts). Its counter is here and not in the site's Worker, which could not then be deployed
 * without it again.
 *
 * It reads only LIVE_* settings, so one left over from the test site turns nothing on. It checks
 * a member's token against the public keys it was deployed with and asks Supabase nothing.
 */
import { type Limits, TrialBudget } from '../trial-budget.ts';
import { type GatewaySite, type TrialEnv, trialGateway } from '../trial-gateway.ts';
import { VISITOR } from './visitor.ts';

export interface LiveEnv extends Pick<TrialEnv, 'TRIAL_BUDGET' | 'TRIAL_LIMITER'> {
  LIVE_ANALYTICS_ENABLED?: string;
  LIVE_REPLAY?: string;
  /** Members' coded IDs, comma-separated: who may be recorded, and whose visits are testing. */
  LIVE_RECORDERS?: string;
  LIVE_TESTERS?: string;
  LIVE_POSTHOG_TOKEN?: string;
  LIVE_MEMBER_SECRET?: string;
  LIVE_JWKS?: string;
  LIVE_SUPABASE_URL?: string;
}

const live: GatewaySite = {
  env: 'live',
  host: 'thesciclub.com',
  addresses: ['https://thesciclub.com'],
  trialTools: false,
  accountConsent: false,
  qa: (listed) => listed,
};

/**
 * PostHog's free allowance is one for the test site and live together (a month: 1 million events,
 * 100,000 errors, 5,000 recordings). The test site may use 600,000, 10,000 and 2,000 of them
 * (trial-budget.ts), so with these the two stay at 90% or less. The daily events limit keeps one
 * bad day from using up the month. Cloudflare's 100,000 requests a day are the whole club's.
 */
export class PilotBudget extends TrialBudget {
  protected override limits: Limits = {
    monthly: {
      events: 300_000,
      exceptions: 20_000,
      webReplay: 1_000,
      flags: 0,
      surveys: 0,
      nativeReplay: 0,
    },
    daily: { requests: 15_000, replay: 3_000, events: 20_000 },
  };
}

export default {
  fetch(request: Request, env: LiveEnv): Promise<Response> {
    // Named one by one: the settings left out (survey, store apps) are the test site's alone.
    const settings: Record<string, unknown> = {
      TRIAL_BUDGET: env.TRIAL_BUDGET,
      // By the visitor the site's Worker names: every request here comes from that Worker.
      TRIAL_LIMITER: env.TRIAL_LIMITER && {
        limit: () => env.TRIAL_LIMITER?.limit({ key: request.headers.get(VISITOR) ?? 'unknown' }),
      },
      TRIAL_ENABLED: env.LIVE_ANALYTICS_ENABLED,
      TRIAL_REPLAY: env.LIVE_REPLAY,
      TRIAL_RECORDERS: env.LIVE_RECORDERS,
      TRIAL_TESTERS: env.LIVE_TESTERS,
      POSTHOG_PROJECT_TOKEN: env.LIVE_POSTHOG_TOKEN,
      TRIAL_MEMBER_SECRET: env.LIVE_MEMBER_SECRET,
      TRIAL_TEST_JWKS: env.LIVE_JWKS,
      VITE_SUPABASE_URL: env.LIVE_SUPABASE_URL,
      PROOF_ISSUER: 'club-live-analytics',
    };
    return trialGateway(request, settings, live);
  },
};
