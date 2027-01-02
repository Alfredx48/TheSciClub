// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Change, Release } from './change-log';
import { fixOf, inTheApp, told, versionAtLeast } from './feedback-fix';

const change = (key: string, more: Partial<Change> = {}): Change => ({
  sha: key.slice(0, 8),
  key,
  by: 'a',
  at: '2026-12-01T00:00:00.000Z',
  title: `change ${key}`,
  surface: 'Chat',
  app: true,
  ...more,
});

const release = (changes: Change[]): Release => ({
  id: 'r',
  kind: 'release',
  at: '2026-12-01T00:00:00.000Z',
  day: '2026-12-01',
  week: '2026-11-30',
  changes,
});

// Newest first, as the change log has them: 1.7.0 was built at c3, 1.6.1 at c1.
const log = {
  releases: [
    release([change('c4c4c4c4c4c4'), change('c3c3c3c3c3c3', { ios: '1.7.0' })]),
    release([
      change('c2c2c2c2c2c2'),
      change('dbdbdbdbdbdb', { app: false }),
      change('c1c1c1c1c1c1', { ios: '1.6.1' }),
    ]),
  ],
  staged: [change('s1s1s1s1s1s1')],
};

describe('where a fix is', () => {
  it('is in the first version built at or after it, and in the App Store once that is', () => {
    expect(fixOf(log, [], 'c2c2c2c2c2c2', '1.6.1')?.app).toEqual({
      kind: 'built',
      version: '1.7.0',
    });
    expect(fixOf(log, [], 'c2c2c2c2c2c2', '1.7.0')?.app).toEqual({
      kind: 'in-store',
      version: '1.7.0',
    });
    expect(fixOf(log, [], 'c1c1c1c1c1c1', '1.6.1')?.app).toEqual({
      kind: 'in-store',
      version: '1.6.1',
    });
    // Unknown store: built, never claimed out.
    expect(fixOf(log, [], 'c3c3c3c3c3c3', null)?.app).toEqual({ kind: 'built', version: '1.7.0' });
    expect(fixOf(log, [], 'c4c4c4c4c4c4', '1.7.0')?.app).toEqual({ kind: 'next' });
  });

  it('reaches the app with the website when the app’s own copy did not change', () => {
    const fix = fixOf(log, [], 'dbdbdbdbdbdb', '1.6.1');
    expect(fix).toMatchObject({ web: 'live', app: { kind: 'with-web' } });
    expect(told(fix)).toEqual({ web: true, app: true, version: null });
  });

  it('is not on the website or in a version while staged or on tests', () => {
    const staged = fixOf(log, [], 's1s1s1s1s1s1', '9.9.9');
    expect(staged).toMatchObject({ web: 'staged', app: { kind: 'next' } });
    expect(told(staged)).toEqual({ web: false, app: false, version: null });
    expect(fixOf(log, [change('t1t1t1t1t1t1')], 't1t1t1t1t1t1', null)?.web).toBe('tests');
    expect(fixOf(log, [], 'nonenonenone', null)).toBeNull();
  });

  it('says a built version so the scheduled job can tell the App Store one later', () => {
    expect(told(fixOf(log, [], 'c2c2c2c2c2c2', '1.6.1'))).toEqual({
      web: true,
      app: false,
      version: '1.7.0',
    });
  });

  it('counts only what the app is built from, not its tests, as needing a version', () => {
    expect(inTheApp(['supabase/migrations/x.sql', 'src/lib/a.test.ts'])).toBe(false);
    expect(inTheApp(['supabase/functions/x/index.ts', 'src/lib/a.ts'])).toBe(true);
    expect(versionAtLeast('1.10.0', '1.9.2')).toBe(true);
    expect(versionAtLeast('1.6.1', '1.7.0')).toBe(false);
  });
});
