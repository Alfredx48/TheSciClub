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
import { colorOf, GOLD, GREEN, NAVY, PIN_COLORS } from './families';
import { translate } from './languages/words';
import { MAP_STYLE } from './map-style';
import { PIN_RATIO, pinImages, pinOf } from './pins';
import { isSport, type SportId } from './sports';

setWorkerUrl(workerUrl);

const SOURCE = 'places';
const CIRCLES = 'circles';
const PINS = 'pins';
const NAMES = 'names';
/** Clear of the map's credits and buttons, and less at the sides of a phone's narrow map. */
const paddingIn = (box: HTMLElement | null, full: boolean) => {
  const side = !full && (box?.clientWidth ?? 0) < 500 ? 24 : 48;
  // Filling the screen, the search box and what it found are over the top of it.
  return { top: full ? 190 : 60, right: side, bottom: 72, left: side };
};
/** Counted on their own, each in its own color, on the upper edge of a circle: `side` 1 is its right. */
const APART = [
  { what: 'makers', pin: 'maker', color: GOLD, ink: NAVY, side: 1 },
  { what: 'grants', pin: 'grants', color: GREEN, ink: '#fff', side: -1 },
] as const;
const allOf = (what: string): ExpressionSpecification => [
  '==',
  ['get', what],
  ['get', 'point_count'],
];
const OTHERS: ExpressionSpecification = [
  '-',
  ['get', 'point_count'],
  ['+', ['get', 'makers'], ['get', 'grants']],
];
/** The one color of the places in a circle, where they all have the same, else navy. */
const SHARED_COLOR: ExpressionSpecification = [
  'case',
  ['==', ['get', 'least'], ['get', 'most']],
  ['to-color', ['at', ['get', 'least'], ['literal', PIN_COLORS]]],
  NAVY,
];
/** By what a circle holds: only makers, only grants, or anything else. */
const byWhat = (
  makers: string,
  grants: string,
  others: string | ExpressionSpecification,
): ExpressionSpecification => ['case', allOf('makers'), makers, allOf('grants'), grants, others];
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
  grants?: true;
  /** What is there: its icon is in the pin. */
  sports?: readonly SportId[];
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
  /** The one sport the map is about: every place's pin has its icon. */
  sport?: SportId | null;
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
  sport = null,
}: Pick<Props<T>, 'places' | 'labelOf' | 'sport'>) => ({
  type: 'FeatureCollection' as const,
  features: places.map((place) => {
    const pin = pinOf(place, sport);
    return {
      type: 'Feature' as const,
      properties: {
        id: place.id,
        // Drawn on the map, so not put in the page's language as other words are.
        label: translate(labelOf(place)),
        pin,
        ...(pin !== 'maker' &&
          pin !== 'grants' && { color: PIN_COLORS.indexOf(colorOf(isSport(pin) ? pin : null)) }),
      },
      geometry: { type: 'Point' as const, coordinates: [place.longitude, place.latitude] },
    };
  }),
});

function addLayers(map: MapLibreMap, pins: Awaited<ReturnType<typeof pinImages>>): void {
  for (const [name, pin] of pins) if (pin) map.addImage(name, pin, { pixelRatio: PIN_RATIO });
  map.addSource(SOURCE, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    cluster: true,
    // On a phone's narrow map, smaller circles that tell more apart.
    clusterRadius: map.getContainer().clientWidth < 500 ? 40 : 58,
    clusterMaxZoom: 17,
    clusterProperties: {
      ...Object.fromEntries(
        APART.map(({ what, pin }) => [what, ['+', ['case', ['==', ['get', 'pin'], pin], 1, 0]]]),
      ),
      // The first and last of its places' colors. Makers and grants, told by circles of their own, have none.
      least: ['min', ['coalesce', ['get', 'color'], PIN_COLORS.length]],
      most: ['max', ['coalesce', ['get', 'color'], -1]],
    },
  });
  map.addLayer({
    id: CIRCLES,
    type: 'circle',
    source: SOURCE,
    filter: ['has', 'point_count'],
    paint: {
      // Like their pins, where all of them are makers or all give grants.
      'circle-color': byWhat(GOLD, GREEN, SHARED_COLOR),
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
      // The makers and the grants in it are counted on their own (below), beside anything else.
      'text-field': ['to-string', ['case', ['>', OTHERS, 0], OTHERS, ['get', 'point_count']]],
      'text-font': ['Noto Sans Bold'],
      'text-size': 14,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': byWhat(NAVY, '#fff', '#fff') },
  });
  // On the circle's upper edge: farther out on a larger circle.
  for (const { what, color, ink, side } of APART)
    for (const [size, least, most, away] of [
      ['small', 0, 10, 14],
      ['medium', 10, 50, 17],
      ['large', 50, Number.MAX_SAFE_INTEGER, 21],
    ] as const) {
      const filter: FilterSpecification = [
        'all',
        ['has', 'point_count'],
        ['>', ['get', what], 0],
        ['>', OTHERS, 0],
        ['>=', ['get', 'point_count'], least],
        ['<', ['get', 'point_count'], most],
      ];
      const offset: [number, number] = [away * side, -away];
      map.addLayer({
        id: `${what}-${size}`,
        type: 'circle',
        source: SOURCE,
        filter,
        paint: {
          'circle-color': color,
          'circle-radius': 11,
          'circle-translate': offset,
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: `${what}-${size}-count`,
        type: 'symbol',
        source: SOURCE,
        filter,
        layout: {
          'text-field': ['to-string', ['get', what]],
          'text-font': ['Noto Sans Bold'],
          'text-size': 12,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': ink, 'text-translate': offset },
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
  sport = null,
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
  const tell = useRef<() => void>(() => undefined);
  /** Where it was last sent. */
  const fitted = useRef(focus);
  // What the map's own listeners read: the newest of each, without making the map again.
  const latest = useRef({ places, focus, camera, sport, labelOf, onView, onPick, onFail, full });
  useEffect(() => {
    latest.current = { places, focus, camera, sport, labelOf, onView, onPick, onFail, full };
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
                fitBoundsOptions: {
                  padding: paddingIn(box.current, latest.current.full),
                  maxZoom: 9,
                },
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

    // Whose map it is opens over a phone's map and its buttons: folded to its "i" as soon as it is
    // there, once, so that the visitor can open it. It is said beside the map too (map-credit.tsx).
    const fold = new MutationObserver(() => {
      const credit = box.current?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
      if (!credit) return;
      fold.disconnect();
      credit.classList.remove('maplibregl-compact-show');
      credit.removeAttribute('open');
    });
    fold.observe(box.current, { subtree: true, attributeFilter: ['class'] });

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
    tell.current = tellView;
    let styled = false;
    made.on('error', (event) => {
      if (!styled) {
        latest.current.onFail();
        return;
      }
      // OpenFreeMap is down: our own state lines, at every distance, say where the pins are.
      const { sourceId, tile } = event as { sourceId?: string; tile?: unknown };
      if (sourceId === 'world' && !tile) made.setLayerZoomRange('states-from-afar', 0, 24);
    });
    const pins = pinImages();
    const drawPlaces = async () => {
      const images = await pins;
      // Left while the pins were drawn.
      if (map.current !== made) return;
      addLayers(made, images);
      ready.current = true;
      void made.getSource<GeoJSONSource>(SOURCE)?.setData(featuresOf(latest.current));
      tellView();
    };
    void made.once('style.load', () => {
      styled = true;
      void drawPlaces();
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
      fold.disconnect();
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
      ?.setData(featuresOf({ places, sport, labelOf: latest.current.labelOf }));
    // Fewer places in the same part of the world: the map stays where the visitor moved it.
    if (focus === fitted.current) {
      tell.current();
      return;
    }
    fitted.current = focus;
    if (focus.length > 0) {
      made.fitBounds(around(focus), {
        padding: paddingIn(box.current, latest.current.full),
        maxZoom: 9,
      });
    }
  }, [places, focus, sport]);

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
