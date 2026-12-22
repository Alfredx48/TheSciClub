import { getSupabase } from '@/lib/supabase';

/**
 * Where a Stats screen's numbers come from: the club's database, or the club's log at Cloudflare
 * (admin/cloudflare-log.ts), which answers the same names with the same shapes, so that both are
 * drawn by one screen and can be compared (the owner, 2026-12-21).
 */
export type ReadStats = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string; code: string } | null }>;

export const readDatabase: ReadStats = (name, args) => getSupabase().rpc(name, args);
