// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// admin/public/load-tests.json is committed to a public repository and served as it is
// (the owner, 2026-12-03). report/admin_export.py in the load-test kit cuts each night down to
// plain results; this keeps a hand edit or a change to that script from publishing more.
describe('load-tests.json', () => {
  const text = readFileSync(path.join(import.meta.dirname, 'public/load-tests.json'), 'utf8');

  it('holds no addresses, keys, project ids, security findings or member details', () => {
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/);
    // Supabase project refs, JWTs and secret keys.
    expect(text).not.toMatch(/\b[a-z]{20}\b/);
    expect(text).not.toMatch(/eyJ[\w-]{10,}/);
    expect(text).not.toMatch(/\bsb_(secret|publishable)_/);
    // Only the fields the page shows: not the reports' bugs and security paragraphs.
    const keys = new Set();
    JSON.parse(text, (key, value) => {
      if (key && !/^\d+$/.test(key)) keys.add(key);
      return value;
    });
    expect([...keys].sort()).toEqual(
      [
        'nights',
        'date',
        'label',
        'release',
        'plans',
        'changes',
        'pro',
        'free',
        'carried',
        'most',
        'direction',
        'headline',
        'clubSize',
        'stages',
        'members',
        'again',
        'tour',
        'minutes',
        'passed',
        'actions',
        'failed',
        'serverErrors',
        'typical',
        'slow',
        'how',
        'what',
        'effect',
        'why',
      ].sort(),
    );
  });
});

describe('bestRecent', () => {
  const night = (date, carried) => ({ date, label: date, plans: { free: { carried } } });

  it("takes the plan's best night in the last week, the latest on a tie, and nothing older", async () => {
    const { bestRecent } = await import('./load-tests.tsx');
    const nights = [
      night('2026-11-25', 15), // eight days before: too old
      night('2026-11-27', 10),
      night('2026-12-01', 10),
      night('2026-12-02', 0),
      night('2026-12-03', 0),
    ];
    expect(bestRecent(nights, 'free')?.date).toBe('2026-12-01');
    expect(bestRecent(nights.slice(0, 1).concat(nights.slice(3)), 'free')).toBeUndefined();
  });
});
