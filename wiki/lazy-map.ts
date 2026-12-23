import { lazy } from 'react';
import type { WikiMap as TheMap } from './map';

/**
 * The map's code is far bigger than the rest of a page, so the page is there first. `lazy` forgets
 * that the places can be of any kind, which the type here says again.
 */
export const WikiMap = lazy(() =>
  import('./map').then(({ WikiMap }) => ({ default: WikiMap })),
) as unknown as typeof TheMap;
