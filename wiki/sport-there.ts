import { ACTIVITIES, textsIn } from './activities';
import type { SportDetails } from './organization-pages';
import { SPORTS, type SportId } from './sports';

/** Two sports in one, of which most places have only one: an archery club has no rifles. */
const ITS_OWN: Readonly<Partial<Record<SportId, Readonly<Record<string, string>>>>> = {
  shooting: { archery: 'Archery', 'target-shooting': 'Shooting', blowgun: 'Blowgun' },
  fishing: { fishing: 'Fishing', hunting: 'Hunting' },
};

/** What an organization's page calls its sport: only what it says it has, there or else about itself. */
export function nameThere(
  sport: SportId,
  details?: SportDetails,
  about: readonly string[] = [],
): string {
  const usual = SPORTS.find(({ id }) => id === sport)?.name ?? '';
  const names = ITS_OWN[sport];
  if (details?.called || !names) return details?.called ?? usual;
  const text = textsIn(details ?? about).join('\n');
  const its = ACTIVITIES.filter((one) => one.sport === sport);
  const said = its.filter((one) => one.said.test(text));
  if (said.length > 1) return usual;
  const only = said[0] ?? its.find((one) => 'usual' in one);
  return (only && names[only.id]) ?? usual;
}
