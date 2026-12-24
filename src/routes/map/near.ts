import { useEffect, useState } from 'react';
import type { MapPoint } from '@/lib/map-data';

/**
 * Rough starting point from Cloudflare's edge (/near, cloudflare/worker.ts) when a member has no
 * home city, plus a starting box that frames the nearest places so sparse areas never open empty.
 */

/** How many nearest places to include when zooming out from a sparse spot. */
const AROUND = 12;
/** Within this many degrees (~10 miles), a home city's default city zoom already has a pin in view. */
const CITY_RADIUS_DEG = 0.15;
/** Metro span (~50 km each side) around an approximate /near spot, or to keep nearby pins local. */
const REGION_DEG = 0.45;
/** Never hold the map longer than this waiting for /near. */
const PATIENCE_MS = 1500;

/**
 * The boxes our self-hosted U.S. PMTiles archive covers (scripts/map-tiles.mjs): lower 48,
 * Alaska, Hawaii, and Puerto Rico. A /near point outside them would open on blank space.
 */
const UNITED_STATES: readonly [west: number, south: number, east: number, north: number][] = [
  [-125.0, 24.4, -66.9, 49.4],
  [-170.0, 51.2, -129.9, 71.4],
  [-160.3, 18.8, -154.7, 22.3],
  [-67.3, 17.9, -65.2, 18.6],
];

export type Bounds = [west: number, south: number, east: number, north: number];

export function inUnitedStates({ latitude, longitude }: MapPoint): boolean {
  return UNITED_STATES.some(
    ([west, south, east, north]) =>
      longitude >= west && longitude <= east && latitude >= south && latitude <= north,
  );
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Monotonic great-circle distance measure (haversine); larger is farther, in no unit. */
export function angularApart(a: MapPoint, b: MapPoint): number {
  const up = Math.sin(radians(a.latitude - b.latitude) / 2);
  const across = Math.sin(radians(a.longitude - b.longitude) / 2);
  return up * up + across * across * Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude));
}

const angleForDegrees = (degrees: number) => {
  const half = Math.sin(radians(degrees) / 2);
  return half * half;
};

const CITY_RADIUS = angleForDegrees(CITY_RADIUS_DEG);
const REGION_RADIUS = angleForDegrees(REGION_DEG);

/**
 * Where the map should open, given a starting spot (`home` or `/near`) and the places on the
 * active layer.
 *
 * - A known home city with a place already close by opens at the crisp city zoom (`center`).
 * - A known home city in a sparse area zooms out just enough to frame the home city and the
 *   nearest places (staying local within ~50 km if any exist there, otherwise up to 12 nearest).
 * - An approximate `/near` spot always frames at least ~50 km around itself plus the nearest
 *   places, because IP location is rounded to ~10 km.
 */
export function openingView(
  spot: MapPoint | null,
  places: readonly MapPoint[],
  options: { approximate?: boolean } = {},
): { center: [number, number] } | { bounds: Bounds } | null {
  if (!spot) return null;
  const approximate = options.approximate === true;
  const ranked = places
    .map((place) => ({ place, far: angularApart(spot, place) }))
    .toSorted((a, b) => a.far - b.far);

  if (!approximate) {
    const closest = ranked[0];
    if (!closest || closest.far <= CITY_RADIUS) {
      return { center: [spot.longitude, spot.latitude] };
    }
  }

  const nearby = ranked.filter(({ far }) => far <= REGION_RADIUS).slice(0, AROUND);
  const picked = (nearby.length > 0 ? nearby : ranked.slice(0, AROUND)).map(({ place }) => place);

  const points: MapPoint[] = approximate
    ? [
        { latitude: spot.latitude - REGION_DEG, longitude: spot.longitude },
        { latitude: spot.latitude + REGION_DEG, longitude: spot.longitude },
        ...picked,
      ]
    : [spot, ...picked];

  let west = Number.POSITIVE_INFINITY;
  let south = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    if (point.longitude < west) west = point.longitude;
    if (point.longitude > east) east = point.longitude;
    if (point.latitude < south) south = point.latitude;
    if (point.latitude > north) north = point.latitude;
  }
  return { bounds: [west, south, east, north] };
}

/** Null when unavailable or outside our U.S. tiles; undefined until asked. */
let known: MapPoint | null | undefined;
let asked: Promise<MapPoint | null> | undefined;

/** Asks Cloudflare's /near once (no permission prompt); returns null on error or outside U.S. */
export async function askNear(fetcher: typeof fetch = fetch): Promise<MapPoint | null> {
  try {
    const response = await fetcher('/near', { signal: AbortSignal.timeout(PATIENCE_MS) });
    if (!response.ok) return null;
    const { latitude, longitude } = (await response.json()) as Partial<MapPoint>;
    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      return null;
    }
    const spot: MapPoint = { latitude, longitude };
    return inUnitedStates(spot) ? spot : null;
  } catch {
    return null;
  }
}

/** For tests: clears the session's cached /near answer. */
export function resetNearCache(): void {
  known = undefined;
  asked = undefined;
}

/**
 * Resolves to the visitor's rough U.S. location when `needed` is true, `undefined` while waiting,
 * or `null` when not needed or unavailable. Cached for the session so switching tabs asks once.
 */
export function useNear(needed: boolean): MapPoint | null | undefined {
  const [spot, setSpot] = useState<MapPoint | null | undefined>(() =>
    needed ? known : (known ?? null),
  );
  useEffect(() => {
    if (!needed) {
      setSpot(known ?? null);
      return;
    }
    if (known !== undefined) {
      setSpot(known);
      return;
    }
    setSpot(undefined);
    let active = true;
    asked ??= askNear().then((result) => {
      known = result;
      return result;
    });
    void asked.then((result) => {
      if (active) setSpot(result);
    });
    return () => {
      active = false;
    };
  }, [needed]);
  return needed ? spot : (known ?? null);
}
