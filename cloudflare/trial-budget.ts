// One test-only Durable Object serializes reservations before any upstream
// request. Reserve attempts, including retries, even if PostHog times out.
// No traffic identifiers, paths or event bodies enter storage.
const testLimits = {
  events: 600_000,
  flags: 50_000,
  exceptions: 10_000,
  surveys: 500,
  webReplay: 2_000,
  nativeReplay: 1_000,
};
type Meter = keyof typeof testLimits;
export interface Limits {
  /** Over any 32 days. */
  monthly: Record<Meter, number>;
  /** Of `requests`, `replay` is the most recordings may use. */
  daily: { requests: number; replay: number; events: number };
}
export type TrialCost = Partial<Record<Meter, number>>;
interface Usage {
  day: string;
  requests: number;
  replayRequests: number;
  // Retain daily totals only. A rolling 32 UTC dates covers a monthly
  // billing period even when the provider uses another time zone or reset day.
  days: Record<string, TrialCost>;
}
interface Storage {
  get(
    key: string,
  ): Promise<(Omit<Usage, 'replayRequests'> & { replayRequests?: number }) | undefined>;
  put(key: string, value: Usage): Promise<void>;
}
interface State {
  storage: Storage;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}
export interface BudgetBinding {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export async function reserve(
  binding: BudgetBinding | undefined,
  cost: TrialCost,
  recording?: { member: string; session: string },
): Promise<boolean> {
  if (!binding) return false;
  try {
    const stub = binding.get(binding.idFromName('trial'));
    const headers = new Headers();
    if (recording) {
      // Send only a fingerprint of this recording to the internal counter.
      const input = new TextEncoder().encode(JSON.stringify([recording.member, recording.session]));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
      headers.set(
        'X-Recording',
        Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''),
      );
    }
    const result = await stub.fetch(
      new Request('https://budget/reserve', {
        method: 'POST',
        headers,
        body: JSON.stringify(cost),
      }),
    );
    return result.status === 204;
  } catch {
    return false;
  }
}

export class TrialBudget {
  // Memory only. Eviction or 30 minutes of inactivity counts another
  // recording conservatively. Every chunk still costs one daily request.
  private recordings = new Map<string, number>();
  private state: State;
  // Reserve at least half the day's capacity for regular events, flags and identity.
  protected limits: Limits = {
    monthly: testLimits,
    daily: { requests: 10_000, replay: 5_000, events: testLimits.events },
  };
  constructor(state: State) {
    this.state = state;
  }
  async fetch(request: Request): Promise<Response> {
    const cost: unknown = await request.json().catch(() => null);
    if (!cost || typeof cost !== 'object' || Array.isArray(cost))
      return new Response(null, { status: 400 });
    const { monthly, daily } = this.limits;
    const accepted = await this.state.blockConcurrencyWhile(async () => {
      const day = new Date().toISOString().slice(0, 10);
      const previous = await this.state.storage.get('usage');
      if (previous && previous.day > day) return false;
      const cutoff = new Date(Date.parse(day) - 31 * 86_400_000).toISOString().slice(0, 10);
      const days = Object.fromEntries(
        Object.entries(previous?.days ?? {}).filter(([date]) => date >= cutoff),
      );
      const today = { ...days[day] };
      const usage: Usage = {
        day,
        requests: previous?.day === day ? previous.requests + 1 : 1,
        replayRequests: previous?.day === day ? (previous.replayRequests ?? previous.requests) : 0,
        days: { ...days, [day]: today },
      };
      if (usage.requests > daily.requests) return false;
      if (Object.hasOwn(cost, 'webReplay') || Object.hasOwn(cost, 'nativeReplay')) {
        usage.replayRequests += 1;
        if (usage.replayRequests > daily.replay) return false;
      }
      const fingerprint = request.headers.get('X-Recording');
      const now = Date.now();
      for (const [key, expires] of this.recordings) {
        if (expires > now) break;
        this.recordings.delete(key);
      }
      let recordingKey: string | undefined;
      for (const [key, value] of Object.entries(cost) as [string, unknown][]) {
        if (
          !Object.hasOwn(monthly, key) ||
          typeof value !== 'number' ||
          !Number.isSafeInteger(value) ||
          value < 0
        )
          return false;
        const meter = key as Meter;
        if (
          (meter === 'webReplay' || meter === 'nativeReplay') &&
          value === 1 &&
          fingerprint &&
          /^[a-f0-9]{64}$/.test(fingerprint)
        ) {
          recordingKey = meter + fingerprint;
          if (this.recordings.has(recordingKey)) continue;
        }
        const used = Object.values(days).reduce((sum, totals) => sum + (totals[meter] ?? 0), 0);
        if (used + value > monthly[meter]) return false;
        today[meter] = (today[meter] ?? 0) + value;
        if (meter === 'events' && today[meter] > daily.events) return false;
      }
      await this.state.storage.put('usage', usage);
      if (recordingKey) {
        this.recordings.delete(recordingKey);
        this.recordings.set(recordingKey, now + 30 * 60_000);
      }
      return true;
    });
    return new Response(null, { status: accepted ? 204 : 429 });
  }
}
