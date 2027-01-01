// Separate entry point for --env tests. The live Worker never imports the trial.
import { trialGateway } from './trial-gateway.ts';
import { type MapEnv, trialMap } from './trial-map.ts';
import site from './worker.ts';

export { TrialBudget } from './trial-budget.ts';
export { TrialConsent } from './trial-consent.ts';

export default {
  fetch(request: Request, env: MapEnv): Promise<Response> {
    if (new URL(request.url).pathname === '/analytics/map') return trialMap(request, env);
    if (new URL(request.url).pathname.startsWith('/analytics/')) return trialGateway(request, env);
    return site.fetch(request, env);
  },
};
