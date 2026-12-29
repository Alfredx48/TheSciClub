import { lazy, Suspense } from 'react';
import type { FindProps, Find as TheFind } from './find';

/** The map brings every organization along, so the rest of the page works before it. */
const Later = lazy(() =>
  import('./find').then(({ Find }) => ({ default: Find })),
) as typeof TheFind;

export const Find = (props: FindProps) => (
  <Suspense fallback={<p className="min-h-[80vh] p-4 text-ink2">Loading the map…</p>}>
    <Later {...props} />
  </Suspense>
);
