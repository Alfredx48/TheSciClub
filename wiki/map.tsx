import { Maximize2, Minimize2 } from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibreMap,
  type MapMouseEvent,
  setWorkerUrl,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { useEffect, useRef } from 'react';
import { MAP_STYLE } from './map-style';

setWorkerUrl(workerUrl);

const SOURCE = 'places';
const CIRCLES = 'circles';
const PINS = 'pins';
const NAMES = 'names';
const NAVY = '#102a4c';
const GOLD = '#d4a83a';
/** Clear of the map's credits and buttons, and less at the sides of a phone's narrow map. */
const paddingIn = (box: HTMLElement | null) => {
  const side = (box?.clientWidth ?? 0) < 500 ? 24 : 48;
  return { top: 60, right: side, bottom: 72, left: side };
};
const ALL_MAKERS: ExpressionSpecification = ['==', ['get', 'makers'], ['get', 'point_count']];
/** Half a 44px target around a tap. */
const REACH = 22;
/** Closer than this, places in one circle are at one address: list them instead of zooming. */
const CLOSEST = 14;

/** Anything with a spot on the map. */
export interface Point {
  id: string;
  latitude: number;
  longitude: number;
  /** Drawn in the other colors. */
  maker?: true;
}

export interface Camera {
  center: [longitude: number, latitude: number];
  zoom: number;
}

type Spot = Pick<Point, 'latitude' | 'longitude'>;

interface Props<T extends Point> {
  places: readonly T[];
  /** The part of the map to show. All of the places, if it is not given. */
  focus?: readonly Spot[];
  /** Where to begin instead: as it was left. */
  camera?: Camera | null;
  /** What is written under its pin. */
  labelOf: (place: T) => string;
  /** Which of them are in the part of the map on screen, told each time it stops moving. */
  onView: (ids: string[], of: readonly T[], camera: Camera) => void;
  /** One pin, or several at one address. */
  onPick: (ids: string[]) => void;
  /** The map could not be shown. */
  onFail: () => void;
  /** Filling the screen: one finger moves it, as there is no page to scroll. */
  full?: boolean;
  /** Offers to fill the screen, and to come back from it. */
  onFull?: (full: boolean) => void;
}

function around(places: readonly Spot[]): LngLatBounds {
  const bounds = new LngLatBounds();
  for (const { longitude, latitude } of places) bounds.extend([longitude, latitude]);
  return bounds;
}

const featuresOf = <T extends Point>({
  places,
  labelOf,
}: Pick<Props<T>, 'places' | 'labelOf'>) => ({
  type: 'FeatureCollection' as const,
  features: places.map((place) => ({
    type: 'Feature' as const,
    properties: {
      id: place.id,
      label: labelOf(place),
      pin: place.maker ? 'maker' : 'pin',
    },
    geometry: { type: 'Point' as const, coordinates: [place.longitude, place.latitude] },
  })),
});

/** A pin drawn at twice its size, for sharp screens. */
function pinImage(color: string, dot: string): ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = 56;
  canvas.height = 72;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.scale(2, 2);
  context.fillStyle = color;
  context.strokeStyle = '#fff';
  context.lineWidth = 2;
  const drop = new Path2D('M14 34C14 34 26 21 26 13A12 12 0 0 0 2 13C2 21 14 34 14 34Z');
  context.fill(drop);
  context.stroke(drop);
  context.fillStyle = dot;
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
    // On a phone's narrow map, smaller circles that tell more apart.
    clusterRadius: map.getContainer().clientWidth < 500 ? 40 : 58,
    clusterMaxZoom: 17,
    clusterProperties: { makers: ['+', ['case', ['==', ['get', 'pin'], 'maker'], 1, 0]] },
  });
  map.addLayer({
    id: CIRCLES,
    type: 'circle',
    source: SOURCE,
    filter: ['has', 'point_count'],
    paint: {
      // Gold like their pins, where all of them are makers.
      'circle-color': ['case', ALL_MAKERS, GOLD, NAVY],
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
      // The makers in it are counted on their own, in gold (below).
      'text-field': [
        'to-string',
        ['case', ALL_MAKERS, ['get', 'makers'], ['-', ['get', 'point_count'], ['get', 'makers']]],
      ],
      'text-font': ['Noto Sans Bold'],
      'text-size': 14,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': ['case', ALL_MAKERS, NAVY, '#fff'] },
  });
  const some: FilterSpecification = [
    'all',
    ['has', 'point_count'],
    ['>', ['get', 'makers'], 0],
    ['<', ['get', 'makers'], ['get', 'point_count']],
  ];
  // On the circle's upper right edge: farther out on a larger circle.
  for (const [size, least, most, away] of [
    ['small', 0, 10, 14],
    ['medium', 10, 50, 17],
    ['large', 50, Number.MAX_SAFE_INTEGER, 21],
  ] as const) {
    const filter: FilterSpecification = [
      'all',
      some,
      ['>=', ['get', 'point_count'], least],
      ['<', ['get', 'point_count'], most],
    ];
    map.addLayer({
      id: `makers-${size}`,
      type: 'circle',
      source: SOURCE,
      filter,
      paint: {
        'circle-color': GOLD,
        'circle-radius': 11,
        'circle-translate': [away, -away],
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 1.5,
      },
    });
    map.addLayer({
      id: `makers-${size}-count`,
      type: 'symbol',
      source: SOURCE,
      filter,
      layout: {
        'text-field': ['to-string', ['get', 'makers']],
        'text-font': ['Noto Sans Bold'],
        'text-size': 12,
        'text-allow-overlap': true,
      },
      paint: { 'text-color': NAVY, 'text-translate': [away, -away] },
    });
  }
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
  for (const [name, color, dot] of [
    ['pin', NAVY, GOLD],
    ['maker', GOLD, NAVY],
  ] as const) {
    const pin = pinImage(color, dot);
    if (pin) map.addImage(name, pin, { pixelRatio: 2 });
  }
  map.addLayer({
    id: PINS,
    type: 'symbol',
    source: SOURCE,
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': ['get', 'pin'],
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
export function WikiMap<T extends Point>({
  places,
  focus = places,
  camera = null,
  labelOf,
  onView,
  onPick,
  onFail,
  full = false,
  onFull,
}: Props<T>) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const ready = useRef(false);
  // What the map's own listeners read: the newest of each, without making the map again.
  const latest = useRef({ places, focus, camera, labelOf, onView, onPick, onFail });
  useEffect(() => {
    latest.current = { places, focus, camera, labelOf, onView, onPick, onFail };
  });

  useEffect(() => {
    if (!box.current) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let made: MapLibreMap;
    try {
      made = new MapLibreMap({
        container: box.current,
        style: MAP_STYLE,
        // One place is shown with its town around it; the world, when a search found none.
        ...(latest.current.camera ??
          (latest.current.focus.length > 0
            ? {
                bounds: around(latest.current.focus),
                fitBoundsOptions: { padding: paddingIn(box.current), maxZoom: 9 },
              }
            : { center: [0, 30], zoom: 0 })),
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
        { center: made.getCenter().toArray(), zoom: made.getZoom() },
      );
    };
    made.on('error', (event) => {
      if (!ready.current) {
        latest.current.onFail();
        return;
      }
      // OpenFreeMap is down: our own state lines, at every distance, say where the pins are.
      const { sourceId, tile } = event as { sourceId?: string; tile?: unknown };
      if (sourceId === 'world' && !tile) made.setLayerZoomRange('states-from-afar', 0, 24);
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

    // Its box changes size when it fills the screen, and when the window turns.
    const resized = new ResizeObserver(() => {
      made.resize();
    });
    resized.observe(box.current);

    return () => {
      resized.disconnect();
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
    if (focus.length > 0) {
      made.fitBounds(around(focus), { padding: paddingIn(box.current), maxZoom: 9 });
    }
  }, [places, focus]);

  useEffect(() => {
    const gestures = map.current?.cooperativeGestures;
    if (full) gestures?.disable();
    else gestures?.enable();
  }, [full]);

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
        {onFull && (
          <button
            type="button"
            aria-label={full ? 'Close full screen' : 'Full screen'}
            aria-pressed={full}
            onClick={() => {
              onFull(!full);
            }}
            className="grid h-11 w-11 place-items-center rounded-full border border-line bg-paper text-ink shadow hover:bg-tint"
          >
            {full ? (
              <Minimize2 aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Maximize2 aria-hidden="true" className="h-5 w-5" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
