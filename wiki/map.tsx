import 'maplibre-gl/dist/maplibre-gl.css';
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibreMap,
  type MapMouseEvent,
  setWorkerUrl,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { useEffect, useRef } from 'react';
import type { Placed } from './organizations';

setWorkerUrl(workerUrl);

const STYLE = 'https://tiles.openfreemap.org/styles/positron';
const SOURCE = 'places';
const CIRCLES = 'circles';
const PINS = 'pins';
const NAMES = 'names';
const NAVY = '#102a4c';
const GOLD = '#d4a83a';
/** Clear of the map's credits, along its foot. */
const PADDING = { top: 48, right: 48, bottom: 72, left: 48 };
/** Half a 44px target around a tap. */
const REACH = 22;
/** Closer than this, places in one circle are at one address: list them instead of zooming. */
const CLOSEST = 14;

interface Props {
  places: readonly Placed[];
  /** What is written under its pin. */
  labelOf: (place: Placed) => string;
  /** Which of them are in the part of the map on screen, told each time it stops moving. */
  onView: (ids: string[], of: readonly Placed[]) => void;
  /** One pin, or several at one address. */
  onPick: (ids: string[]) => void;
  /** The map could not be shown. */
  onFail: () => void;
}

function around(places: readonly Placed[]): LngLatBounds {
  const bounds = new LngLatBounds();
  for (const { longitude, latitude } of places) bounds.extend([longitude, latitude]);
  return bounds;
}

const featuresOf = ({ places, labelOf }: Pick<Props, 'places' | 'labelOf'>) => ({
  type: 'FeatureCollection' as const,
  features: places.map((place) => ({
    type: 'Feature' as const,
    properties: { id: place.id, label: labelOf(place) },
    geometry: { type: 'Point' as const, coordinates: [place.longitude, place.latitude] },
  })),
});

/** A pin drawn at twice its size, for sharp screens. */
function pinImage(): ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = 56;
  canvas.height = 72;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.scale(2, 2);
  context.fillStyle = NAVY;
  context.strokeStyle = '#fff';
  context.lineWidth = 2;
  const drop = new Path2D('M14 34C14 34 26 21 26 13A12 12 0 0 0 2 13C2 21 14 34 14 34Z');
  context.fill(drop);
  context.stroke(drop);
  context.fillStyle = GOLD;
  context.beginPath();
  context.arc(14, 13, 4.5, 0, Math.PI * 2);
  context.fill();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function addLayers(map: MapLibreMap): void {
  map.addSource(SOURCE, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    cluster: true,
    clusterRadius: 58,
    clusterMaxZoom: 17,
  });
  map.addLayer({
    id: CIRCLES,
    type: 'circle',
    source: SOURCE,
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': NAVY,
      'circle-radius': ['step', ['get', 'point_count'], 16, 10, 20, 50, 25],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'counts',
    type: 'symbol',
    source: SOURCE,
    filter: ['has', 'point_count'],
    layout: {
      'text-field': ['get', 'point_count_abbreviated'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 14,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#fff' },
  });
  // A pin's name, as on the club's map, where there is room for it. Under the
  // pins, which take their room first, so that no name covers one.
  map.addLayer({
    id: NAMES,
    type: 'symbol',
    source: SOURCE,
    filter: ['!', ['has', 'point_count']],
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-anchor': 'top',
      'text-offset': [0, 0.3],
      'text-padding': 0,
      'text-max-width': 9,
    },
    paint: { 'text-color': NAVY, 'text-halo-color': '#fff', 'text-halo-width': 1.6 },
  });
  const pin = pinImage();
  if (pin) map.addImage('pin', pin, { pixelRatio: 2 });
  map.addLayer({
    id: PINS,
    type: 'symbol',
    source: SOURCE,
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': 'pin',
      'icon-anchor': 'bottom',
      'icon-allow-overlap': true,
      'icon-padding': 0,
    },
  });
}

/**
 * The map: a pin for one place, a numbered circle for several. Its places are
 * also listed beside it (landing-page.tsx), which is what a keyboard or a
 * screen reader uses.
 */
export function WikiMap({ places, labelOf, onView, onPick, onFail }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const ready = useRef(false);
  // What the map's own listeners read: the newest of each, without making the map again.
  const latest = useRef({ places, labelOf, onView, onPick, onFail });
  useEffect(() => {
    latest.current = { places, labelOf, onView, onPick, onFail };
  });

  useEffect(() => {
    if (!box.current) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let made: MapLibreMap;
    try {
      made = new MapLibreMap({
        container: box.current,
        style: STYLE,
        // One place is shown with its town around it; the world, when a search found none.
        ...(latest.current.places.length > 0
          ? {
              bounds: around(latest.current.places),
              fitBoundsOptions: { padding: PADDING, maxZoom: 12 },
            }
          : { center: [0, 30], zoom: 0 }),
        // Under 0, so that the whole world fits on a phone.
        minZoom: -2,
        maxZoom: 17,
        maxPitch: 0,
        dragRotate: false,
        pitchWithRotate: false,
        // Scrolling down the page must not zoom the map.
        cooperativeGestures: true,
        reduceMotion: still,
        attributionControl: { compact: true },
      });
    } catch {
      latest.current.onFail();
      return;
    }
    map.current = made;
    made.touchZoomRotate.disableRotation();

    // Whose map it is opens over a phone's map; it folds to its "i", as OpenStreetMap allows.
    const fold = window.setTimeout(() => {
      const credit = box.current?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
      credit?.classList.remove('maplibregl-compact-show');
      credit?.removeAttribute('open');
    }, 5000);

    const tellView = () => {
      const bounds = made.getBounds();
      latest.current.onView(
        latest.current.places
          .filter(({ longitude, latitude }) =>
            // The map runs on past the date line, where longitudes go on past 180.
            [-360, 0, 360].some((turn) => bounds.contains([longitude + turn, latitude])),
          )
          .map(({ id }) => id),
        latest.current.places,
      );
    };
    made.on('error', () => {
      if (!ready.current) latest.current.onFail();
    });
    void made.once('style.load', () => {
      addLayers(made);
      ready.current = true;
      void made.getSource<GeoJSONSource>(SOURCE)?.setData(featuresOf(latest.current));
      tellView();
    });
    made.on('moveend', tellView);

    const near = ({ point: { x, y } }: MapMouseEvent) =>
      ready.current
        ? made.queryRenderedFeatures(
            [
              [x - REACH, y - REACH],
              [x + REACH, y + REACH],
            ],
            { layers: [PINS, CIRCLES, NAMES] },
          )
        : [];
    made.on('click', (event) => {
      const [hit] = near(event);
      if (!hit) return;
      const { id, cluster_id: cluster } = hit.properties as { id?: string; cluster_id?: number };
      if (cluster === undefined) {
        if (id) latest.current.onPick([id]);
        return;
      }
      void made
        .getSource<GeoJSONSource>(SOURCE)
        ?.getClusterLeaves(cluster, Number.POSITIVE_INFINITY, 0)
        .then((leaves) => {
          const ids = new Set(
            (leaves as { properties: { id: string } }[]).map((leaf) => leaf.properties.id),
          );
          const inside = latest.current.places.filter((place) => ids.has(place.id));
          const bounds = around(inside);
          const camera = made.cameraForBounds(bounds, { padding: 60 });
          if ((camera?.zoom ?? 0) > CLOSEST) latest.current.onPick([...ids]);
          else made.fitBounds(bounds, { padding: 60, maxZoom: CLOSEST });
        });
    });
    made.on('mousemove', (event) => {
      made.getCanvas().style.cursor = near(event).length > 0 ? 'pointer' : '';
    });

    return () => {
      window.clearTimeout(fold);
      ready.current = false;
      map.current = null;
      made.remove();
    };
  }, []);

  useEffect(() => {
    const made = map.current;
    if (!made || !ready.current) return;
    void made
      .getSource<GeoJSONSource>(SOURCE)
      ?.setData(featuresOf({ places, labelOf: latest.current.labelOf }));
    // Another sport: show everywhere it is offered.
    if (places.length > 0) {
      made.fitBounds(around(places), { padding: PADDING, maxZoom: 9 });
    }
  }, [places]);

  const zoom = (by: number) => map.current?.easeTo({ zoom: map.current.getZoom() + by });
  return (
    <div className="relative h-full w-full">
      <div ref={box} className="h-full w-full" />
      <div className="absolute top-3 right-3 grid gap-2">
        {[
          { label: 'Zoom in', sign: '+', by: 1 },
          { label: 'Zoom out', sign: '−', by: -1 },
        ].map(({ label, sign, by }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            onClick={() => zoom(by)}
            className="grid h-11 w-11 place-items-center rounded-full border border-line bg-paper font-bold text-[1.375rem] text-ink leading-none shadow hover:bg-tint"
          >
            {sign}
          </button>
        ))}
      </div>
    </div>
  );
}
