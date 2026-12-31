// Test site only. One Durable Object per member holds that account's analytics
// choice, so every device reads the same answer straight after it changes.
// The object is found by the member's coded ID. No account ID, token or address is stored.

import { decodeJwt } from 'jose';
import { TRIAL_DISCLOSURE } from '../src/lib/trial-contract.ts';
import type { BudgetBinding } from './trial-budget.ts';

/** Change this when what members are told changes: earlier grants then no longer count. */
export const consentDisclosure = TRIAL_DISCLOSURE;

export interface AccountConsent {
  choice: 'unset' | 'granted' | 'declined';
  /** Goes up with every change. A write must name the one it saw. */
  revision: number;
}
interface ConsentWrite {
  choice: 'granted' | 'declined';
  revision: number;
}
interface StoredConsent extends ConsentWrite {
  disclosure: string;
  updated_at: string;
}
interface State {
  storage: {
    get(key: string): Promise<StoredConsent | undefined>;
    put(key: string, value: StoredConsent): Promise<void>;
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

/** `{}` reads (null), a choice and revision write, and anything else is refused (undefined). */
export function parseConsent(body: unknown): ConsentWrite | null | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const keys = Object.keys(body);
  if (!keys.length) return null;
  const { choice, revision } = body as Record<string, unknown>;
  if (
    keys.length !== 2 ||
    (choice !== 'granted' && choice !== 'declined') ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    return undefined;
  return { choice, revision };
}

export class ConsentUnavailable extends Error {}

/** Throws ConsentUnavailable when the store cannot answer. Callers must then collect nothing. */
export async function accountConsent(
  binding: BudgetBinding | undefined,
  member: string,
  write: ConsentWrite | null = null,
): Promise<{ stale: boolean; consent: AccountConsent }> {
  try {
    if (!binding) throw new Error('No consent store');
    const result = await binding
      .get(binding.idFromName(member))
      .fetch(
        new Request('https://consent/', { method: 'POST', body: JSON.stringify(write ?? {}) }),
      );
    if (!result.ok && result.status !== 409) throw new Error('Consent store failed');
    return { stale: result.status === 409, consent: (await result.json()) as AccountConsent };
  } catch (cause) {
    throw new ConsentUnavailable('Consent store unavailable', { cause });
  }
}

/**
 * Whether this visit may be sent on now. Call only after authorizedTrialId has checked the proof.
 * A proof counts only for the grant it was made under, so one from before a withdrawal stays
 * dead after a later grant. Signed-out visits have no account grant.
 */
export async function consentAllows(
  binding: BudgetBinding | undefined,
  id: string,
  proof: string | null,
): Promise<boolean> {
  if (!id.startsWith('m_') || !proof) return false;
  const { consent } = await accountConsent(binding, id);
  return consent.choice === 'granted' && decodeJwt(proof).consent === consent.revision;
}

export class TrialConsent {
  private state: State;
  constructor(state: State) {
    this.state = state;
  }
  async fetch(request: Request): Promise<Response> {
    const write = parseConsent(await request.json().catch(() => null));
    if (write === undefined) return new Response(null, { status: 400 });
    return this.state.blockConcurrencyWhile(async () => {
      const stored = await this.state.storage.get('consent');
      const current: AccountConsent = {
        choice:
          !stored || (stored.choice === 'granted' && stored.disclosure !== consentDisclosure)
            ? 'unset'
            : stored.choice,
        revision: stored?.revision ?? 0,
      };
      if (!write) return Response.json(current);
      if (write.revision !== current.revision) return Response.json(current, { status: 409 });
      // Choosing the same again changes nothing, and leaves other devices' proofs good.
      if (write.choice === current.choice) return Response.json(current);
      const next: AccountConsent = { choice: write.choice, revision: current.revision + 1 };
      await this.state.storage.put('consent', {
        choice: write.choice,
        revision: next.revision,
        disclosure: consentDisclosure,
        updated_at: new Date().toISOString(),
      });
      return Response.json(next);
    });
  }
}
