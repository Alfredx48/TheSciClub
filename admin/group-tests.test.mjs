// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// admin/public/group-tests.json is committed to a public repository and served as it is (the owner,
// 2026-12-11). report/group_export.py in the load-test kit writes it from the group-test runs.
describe('group-tests.json', () => {
  const text = readFileSync(path.join(import.meta.dirname, 'public/group-tests.json'), 'utf8');

  it('holds no addresses, keys, project ids or member details, only the fields the page shows', () => {
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/);
    expect(text).not.toMatch(/\b[a-z]{20}\b/);
    expect(text).not.toMatch(/eyJ[\w-]{10,}/);
    const keys = new Set();
    JSON.parse(text, (key, value) => {
      if (key && !/^\d+$/.test(key)) keys.add(key);
      return value;
    });
    expect([...keys].sort()).toEqual(
      [
        'call',
        'tests',
        'label',
        'people',
        'devices',
        'perMinute',
        'perDevice',
        'what',
        'date',
        'data',
        'robots',
        'pace',
        'minutes',
        'stopped',
        'perRobot',
        'typical',
        'slow',
        'serverErrors',
        'notSeen',
        'passed',
        'how',
      ].sort(),
    );
  });
});
