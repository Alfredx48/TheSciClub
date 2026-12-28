import { describe, expect, it } from 'vitest';
import { cohostIds } from '../ingest.js';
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
});
