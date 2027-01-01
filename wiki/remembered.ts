import type { Filters } from './filters';
import type { Camera } from './map';
import type { Spot } from './near';
import type { Kind } from './organization';
import type { Where } from './where';

/** The part of the world the map shows, where nothing is searched for. */
export type Region = 'near' | 'usa' | 'world';

/** What the map was showing, so that the browser's Back returns to it from an organization's page. */
export interface Remembered {
  kind: Kind;
  filters: Filters;
  words: string;
  region: Region;
  /** About where the visitor is, once that was known. */
  near?: Spot | null | undefined;
  /** The town that was searched for. */
  where?: Where | undefined;
  /** The organization shown alone. */
  only: string | null;
  shown: number;
  camera: Camera | null;
  /** The map filled the screen. */
  full: boolean;
  /** The list was shown in place of the map. */
  asList: boolean;
}

let running = false;
/** The page as it was written out is taken over first: until then nothing may differ from it. */
export const startRemembering = () => {
  running = true;
};

export function remembered(): Remembered | null {
  if (!running) return null;
  return (window.history.state as { find?: Remembered } | null)?.find ?? null;
}

export function remember(find: Remembered) {
  window.history.replaceState({ find }, '');
}
