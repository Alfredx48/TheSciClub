// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { plainCrash } from './crash-words';

// The owner, 2026-12-09: "Can we make sure to log this as well as any other errors".
describe('a database error in Admin › Errors', () => {
  it('says when the app and the database no longer match', () => {
    expect(plainCrash('database', '42703: column members.nickname does not exist')).toMatch(
      /no longer match/,
    );
    expect(plainCrash('database', 'PGRST202: Could not find the function')).toMatch(
      /no longer match/,
    );
  });

  it('says when the database refused in a way the app has no sentence for', () => {
    expect(plainCrash('database', 'XX000: something odd')).toMatch(/no sentence for/);
  });
});
