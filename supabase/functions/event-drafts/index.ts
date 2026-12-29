/**
 * event-drafts: the one way in for the event import that runs in a Claude Code scheduled task
 * (jobs/event-ingest/drafts). That task has no database key and no connector: it can ask which
 * events are new or changed, save drafts, have the checked ones put on the calendar
 * (20261230020000) and say what was missed (20261230000000), and nothing else (20261229230000).
 * handler.ts has what is taken and what is refused.
 *
 * Deployed with verify_jwt = false: the task has no Supabase session. It sends
 * EVENT_DRAFTS_KEY as x-event-drafts-key, which its cloud environment adds to the request, so
 * the session never sees it.
 *
 * Secret (set in the dashboard): EVENT_DRAFTS_KEY, at least 32 letters, another one for each
 * project. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { handle } from './handler.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const headers: Record<string, string> = {
  apikey: SERVICE_KEY,
  'Content-Type': 'application/json',
};
if (!SERVICE_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${SERVICE_KEY}`;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
  });
  if (!response.ok)
    throw new Error(
      `${name} answered ${response.status}: ${(await response.text()).slice(0, 300)}`,
    );
  return response.json();
}

Deno.serve((request) =>
  handle(request, {
    key: Deno.env.get('EVENT_DRAFTS_KEY') ?? '',
    toCheck: async (sources, seen) =>
      (await call('event_drafts_to_check', { p_sources: sources, p_seen: seen })) as string,
    save: async (drafts) => (await call('save_event_drafts', { p_drafts: drafts })) as number,
    publish: () => call('publish_event_drafts', {}),
    saveLists: async (lists) =>
      (await call('save_event_list_checks', { p_lists: lists })) as number,
  }),
);
