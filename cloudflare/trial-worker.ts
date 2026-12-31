// Separate entry point for --env tests. The live Worker never imports the trial.
import { type TrialEnv, trialGateway } from './trial-gateway.ts';
import site, { type Env } from './worker.ts';

export { TrialBudget } from './trial-budget.ts';
export { TrialConsent } from './trial-consent.ts';

export default {
  fetch(request: Request, env: Env & TrialEnv): Promise<Response> {
    if (new URL(request.url).pathname.startsWith('/analytics/')) return trialGateway(request, env);
    return site.fetch(request, env);
  },
};
