// @vitest-environment node
// Every migration must apply on a fresh local stack (`supabase start`,
// `supabase db reset`). The Supabase CLI sends a file without BEGIN, and
// Postgres refuses a bare LOCK TABLE there ("can only be used in transaction
// blocks"). Six migrations of 2026-12-12/13 had one, and a fresh stack stopped
// at the first of them; a lock goes in a DO block instead.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '..', 'supabase', 'migrations');

describe('migrations apply on a fresh local stack', () => {
  it('no migration has a LOCK TABLE outside a DO block or function', () => {
    const bare = readdirSync(dir)
      .filter((name) => name.endsWith('.sql'))
      .filter((name) => /^lock\s+table\b/im.test(readFileSync(join(dir, name), 'utf8')));
    expect(bare).toEqual([]);
  });
});
