import { MapPin } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { loadMapCanvas, type MapMarker } from '@/lib/map';
import type { PagePlace } from '@/lib/organization-page';

/** One place is shown with the streets around it; several, all of them. */
const NEAR = 12;

/** Where an organization is: its own places, on the club's map. */
export function OrganizationMap({ places }: { places: readonly PagePlace[] }) {
  const [MapCanvas] = useState(() => lazy(loadMapCanvas));
  const [unsupported, setUnsupported] = useState(false);
  const pins = new Map<string, MapMarker>();
  for (const { latitude, longitude, name, town } of places) {
    if (latitude === undefined || longitude === undefined) continue;
    const id = `${longitude},${latitude}`;
    if (pins.has(id)) continue;
    pins.set(id, {
      id,
      at: [longitude, latitude],
      children: (
        <span role="img" aria-label={name ?? town ?? 'Here'} className="block text-emphasis">
          <MapPin className="-translate-y-1/2 h-9 w-9 fill-gold text-navy" />
        </span>
      ),
    });
  }
  const markers = [...pins.values()];
  const [first] = markers;
  if (!first || unsupported) return null;
  const across = markers.map(({ at }) => at[0]);
  const up = markers.map(({ at }) => at[1]);
  return (
    <div className="mb-4 h-72 overflow-hidden rounded-2xl border border-line bg-tint">
      <Suspense fallback={<p className="p-4 text-ink2">Loading the map…</p>}>
        <MapCanvas
          label="Map of their places"
          markers={markers}
          className="h-full w-full"
          // One finger scrolls the page, not the map in it.
          onReady={(map) => {
            map?.cooperativeGestures.enable();
          }}
          onUnsupported={() => {
            setUnsupported(true);
          }}
          {...(markers.length === 1
            ? { center: first.at, zoom: NEAR }
            : {
                bounds: [
                  Math.min(...across),
                  Math.min(...up),
                  Math.max(...across),
                  Math.max(...up),
                ] as [number, number, number, number],
                maxBoundsZoom: NEAR,
              })}
        />
      </Suspense>
    </div>
  );
}
