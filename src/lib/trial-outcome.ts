import { trackAction } from '@/lib/posthog';
import type { TrialAction } from '@/lib/trial-contract';

/**
 * Counts how one piece of work ended, for the tests-only analytics trial, and
 * hands back its answer untouched. Only the action's fixed name is counted.
 * An answer nobody can be sure of (`unconfirmed`) counts as neither.
 */
export async function trialOutcome<T extends { ok: boolean }>(
  work: Promise<T>,
  done: TrialAction | null,
  failed: TrialAction | null = null,
): Promise<T> {
  try {
    const result = await work;
    const action = result.ok ? done : 'unconfirmed' in result ? null : failed;
    if (action) trackAction(action);
    return result;
  } catch (e) {
    if (failed) trackAction(failed);
    throw e;
  }
}
