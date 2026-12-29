import { describe, expect, it } from 'vitest';
import { cohostIds, cohostsFrom } from '../ingest.js';
import { hostsOf } from './norcalsci-hosts.js';

const LIONHEART = { host_name: 'The Lionheart Community' };
const SONOMA = {
  host_name: 'Sonoma-Marin SCI Support Group',
  cohost_names: ['The Lionheart Community'],
};

describe('who hosts an event on NorCal SCI’s calendar', () => {
  // The calendar's own words, 2023 to 2026.
  it.each([
    ['The Lionheart Community’s Weekly Wednesdays', 'A weekly Zoom group.', LIONHEART],
    ['Meet Up, Roseville', 'Sutter Health and The Lion Heart Community hosts a meetup', LIONHEART],
    ['Meet Up', 'UC Davis Hospital and The LionHeart Community hosts a meetup', LIONHEART],
    ['Hot August Nights', 'Sutter and The Lionheart Community are hosting a car show', LIONHEART],
    ['Queens of SCI on Zoom', 'Hosted by the Lionheart Community, a supportive group', LIONHEART],
    ['Sonoma-Marin SCI Support Group', 'Virtual on ZOOM', SONOMA],
    ['Support Group', 'The Lionheart Community hosts the Sonoma group', SONOMA],
    // Named, but not as its host.
    ['Caregiver MeetUp', 'Contact: info at The Lionheart Community', {}],
    ['NorCal SCI’s Friday Happy Hour', 'Join us on Zoom.', {}],
  ])('%s: %s', (title, description, hosts) => {
    expect(hostsOf({ title, description })).toEqual(hosts);
  });

  it('adds co-hosts only beside the host they came with', () => {
    const organizations = [
      { id: 'ncs', name: 'NorCal SCI' },
      { id: 'lhc', name: 'The Lionheart Community' },
      { id: 'sms', name: 'Sonoma-Marin SCI Support Group' },
    ];
    expect(cohostIds(SONOMA, { organization_id: 'sms' }, organizations)).toEqual(['lhc']);
    expect(cohostIds(LIONHEART, { organization_id: 'lhc' }, organizations)).toEqual([]);
    // An administrator chose another host, or the club has no such group yet.
    expect(cohostIds(SONOMA, { organization_id: 'ncs' }, organizations)).toEqual([]);
  });

  // 2026-12-29: a co-host taken off by hand came back every night.
  it('leaves the co-hosts of an event that already has its host to people', () => {
    const date = (external_id, start_time, organization_id = 'sms') => ({
      id: `id-${external_id}`,
      external_id,
      start_time,
      organization_id,
      title: 'Sonoma-Marin SCI Support Group',
    });
    const january = date('jan', '2027-01-14T02:00:00+00:00');
    const february = date('feb', '2027-02-11T02:00:00+00:00');
    const march = date('mar', '2027-03-11T02:00:00.000Z');

    expect(cohostsFrom(february, [january, february])).toBeNull();
    // The reader has just given it this host, or it is the first date.
    expect(cohostsFrom(january, [date('jan', january.start_time, 'ncs')])).toBe('reader');
    expect(cohostsFrom(january, [])).toBe('reader');
    // A new date follows the one before it, not a later one or another event.
    const other = { ...february, id: 'other', external_id: 'x', title: 'Caregiver MeetUp' };
    expect(cohostsFrom(march, [february, january, other])).toBe('id-feb');
    expect(cohostsFrom(january, [february])).toBe('reader');
  });
});
