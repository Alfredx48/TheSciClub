// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isShown } from '@/lib/organization-categories';
import { categoryOf, pinOf, sportsOf } from '@/lib/organization-sports';

const organization = (fields: Partial<Parameters<typeof sportsOf>[0]>) => ({
  name: 'Not in the file',
  description: '',
  tags: [],
  ...fields,
});

describe('the sports of an organization that is not in the file', () => {
  it('are read from its description and tags, by whole words', () => {
    expect(sportsOf(organization({ description: 'Handcycling lessons' }))).toEqual(['cycling']);
    expect(sportsOf(organization({ tags: ['Winter sports'] }))).toEqual(['snow']);
    expect(sportsOf(organization({ description: 'A low risk program' }))).toEqual([]);
  });

  it('do not take a gym’s bikes for cycling', () => {
    expect(sportsOf(organization({ category: 'gym', description: 'Stationary bikes' }))).toEqual(
      [],
    );
  });
});

describe('the kinds of organization', () => {
  it('put every sport kind of the database in one, and a hospital that runs sports in two', () => {
    expect(categoryOf('Not in the file', 'team')).toBe('sports');
    expect(pinOf({ category: 'sports', sports: ['paddling', 'kayaking'] })).toBe('sport-paddling');
    expect(pinOf({ category: 'sports', sports: ['paddling', 'golf'] })).toBe('sports');
    const hospital = { category: 'hospital', sports: ['cycling'] };
    expect(isShown(hospital, new Set(['hospital']))).toBe(true);
    expect(isShown(hospital, new Set(['hospital', 'sports']))).toBe(false);
  });
});
