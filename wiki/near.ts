import { useEffect, useState } from 'react';

export interface Spot {
  latitude: number;
  longitude: number;
}

/** How many places the map opens around: enough to choose from. */
const AROUND = 12;
/** Shown at least this far to each side, about 50 km: where the visitor is, is only roughly known. */
const REGION = 0.45;
/** Within a day's trip, 100 miles. */
const NEARBY = 160;
/** With more organizations than this nearby, the map opens there. */
const ENOUGH = 5;
const EARTH = 6371;
/** The map does not wait longer than this to know where to open. */
const PATIENCE = 1500;

/** Null where it cannot be told. Undefined until it has been asked. */
let known: Spot | null | undefined;
let asked: Promise<Spot | null> | undefined;

/** About where the visitor is, from their connection (cloudflare/wiki/worker.ts): no permission asked. */
async function ask(): Promise<Spot | null> {
  try {
    const answer = await fetch('/near', { signal: AbortSignal.timeout(PATIENCE) });
    const { latitude, longitude } = (await answer.json()) as Partial<Spot>;
    return typeof latitude === 'number' && typeof longitude === 'number'
      ? { latitude, longitude }
      : null;
  } catch {
    return null;
  }
}

/** `before` is what it was when the map was left: not asked again, so that the map stays as it was. */
export function useNear(before?: Spot | null): Spot | null | undefined {
  const [near, setNear] = useState(known);
  useEffect(() => {
    // Not from the start: the page as it was written out has no place in it.
    asked ??= before === undefined ? ask() : Promise.resolve(before);
    void asked.then((spot) => {
      known = spot;
      setNear(spot);
    });
  }, [before]);
  return near;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** How far apart two spots are: larger is farther, in no unit. */
export function apart(a: Spot, b: Spot): number {
  const up = Math.sin(radians(a.latitude - b.latitude) / 2);
  const across = Math.sin(radians(a.longitude - b.longitude) / 2);
  return up * up + across * across * Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude));
}

interface Located extends Partial<Spot> {
  maker?: true;
  office?: true;
  organization: { id: string };
}

/** Whether it is within a day's trip. */
export const isNearby = (spot: Spot, place: Spot): boolean =>
  2 * EARTH * Math.asin(Math.sqrt(apart(spot, place))) <= NEARBY;

/** Whether enough organizations are near a spot to open the map there. Makers and grants are not somewhere to go. */
export function enoughAround(spot: Spot, places: readonly Located[]): boolean {
  const nearby = new Set<string>();
  for (const { latitude, longitude, maker, office, organization } of places) {
    if (latitude === undefined || longitude === undefined || maker || office) continue;
    if (isNearby(spot, { latitude, longitude })) nearby.add(organization.id);
  }
  return nearby.size > ENOUGH;
}

/** A spot and the places nearest to it, as the part of the map to show. */
export function aroundSpot(spot: Spot, places: readonly Spot[], side = REGION): Spot[] {
  const nearest = places
    .map((place) => ({ place, far: apart(spot, place) }))
    .toSorted((a, b) => a.far - b.far)
    .slice(0, AROUND);
  return [
    { latitude: spot.latitude - side, longitude: spot.longitude },
    { latitude: spot.latitude + side, longitude: spot.longitude },
    ...nearest.map(({ place: { latitude, longitude } }) => ({
      latitude,
      // Across the date line, on past 180 instead of back around the world.
      longitude: longitude + 360 * Math.round((spot.longitude - longitude) / 360),
    })),
  ];
}

/** A town that was asked for is shown closer: at least this far to each side, about 25 km. */
const TOWN = 0.22;
/** Of those farther than a day's trip, this many, where nobody is closer. */
const FARTHER = 2;

/** A town and who is near it. Where nobody is, the nearest, however far. */
export function aroundTown(town: Spot, places: readonly Spot[]): Spot[] {
  const nearby = places.filter((place) => isNearby(town, place));
  const nearest = places.toSorted((a, b) => apart(town, a) - apart(town, b)).slice(0, FARTHER);
  return aroundSpot(town, nearby.length > 0 ? nearby : nearest, TOWN);
}
