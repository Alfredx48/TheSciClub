import { expect, it } from 'vitest';
import list from '../camps.json';
import { classifyFormat, classifyTags } from '../classify.js';
import { campEvents } from './camps.js';
import { stateOfPlace } from './us-zones.js';

it('gives each camp its days, its state and the Camps filter', () => {
  const events = campEvents(list.camps);
  expect(events.length).toBeGreaterThan(0);
  for (const event of events) {
    const camp = list.camps.find(({ id }) => event.external_id === `camp:${id}`);
    const dayThere = (at) => new Date(at).toLocaleDateString('en-CA', { timeZone: event.timezone });
    expect([dayThere(event.start_time), dayThere(event.end_time)]).toEqual([camp.from, camp.to]);
    // The club's events last 31 days at most.
    expect(Date.parse(event.end_time) - Date.parse(event.start_time)).toBeLessThan(31 * 86_400_000);
    // Canada's are the only ones without a state.
    if (!event.location.endsWith(', ON')) expect(stateOfPlace(event.location)).not.toBeNull();
    expect(classifyFormat(event)).toBe('in_person');
    expect(classifyTags(event)).toContain('camp');
  }
});

it('leaves out a camp that is not for the club’s calendar', () => {
  const [camp] = list.camps;
  expect(campEvents([{ ...camp, notInClub: 'Another feed has it.' }])).toEqual([]);
});
