import { describe, expect, it } from 'vitest';
import { accepted, caseOf } from './agent.js';

// What the agent reads was written by strangers, so its answer is held to the source.
describe('what is kept of the agent’s answer', () => {
  const event = {
    title: 'Practice',
    start_time: '2027-01-02T23:00:00.000Z',
    end_time: '2027-01-03T01:00:00.000Z',
    location: 'Old gym',
    registration_url: 'https://club.example/sign-up/1',
    raw: { entry: 'Practice moved to 4:00 PM at the New Gym' },
  };
  const page = { from: 'https://club.example/', text: 'A team sport for all. Call 510-555-0100.' };
  const keep = (answer) =>
    accepted(
      { verdict: 'corrected', corrections: [], description: '', same: '', note: '', ...answer },
      event,
      caseOf('1', event, { page }),
    );
  const fix = (field, value, quote) => ({ corrections: [{ field, value, quote }] });

  it('takes a value whose quote is in the source, a time as Pacific', () => {
    const { corrections } = keep(fix('start_time', '2027-01-02 16:00', 'moved to 4:00 PM'));
    expect(corrections.start_time.value).toBe('2027-01-03T00:00:00.000Z');
  });

  it.each([
    ['a quote the source does not have', fix('location', 'My house', 'now at my house')],
    ['a link to another site', fix('registration_url', 'https://evil.example/', 'New Gym')],
    ['a field it may not touch', fix('host_name', 'Somebody', 'New Gym')],
    ['a start after its end', fix('start_time', '2027-01-02 18:00', '4:00 PM')],
  ])('refuses %s, and a person is asked', (_, answer) => {
    const kept = keep(answer);
    expect(kept.corrections).toEqual({});
    expect(kept.verdict).toBe('unsure');
  });

  it('takes a description only in the page’s own words, without contact details', () => {
    const described = (description) => keep({ verdict: 'right', description }).description;
    expect(described('A team sport for all.')).toBe('A team sport for all.');
    expect(described('The best sport there is.')).toBeNull();
    expect(described('Call 510-555-0100.')).toBeNull();
  });
});
