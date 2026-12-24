import { describe, expect, it } from 'vitest';
import { askNear, inUnitedStates, openingView } from './near';

describe('opening the map near the member and nearest places', () => {
  it('accepts /near only when it lands inside our U.S. tiles', async () => {
    const chicago = await askNear(() =>
      Promise.resolve(Response.json({ latitude: 41.9, longitude: -87.6 })),
    );
    expect(chicago).toEqual({ latitude: 41.9, longitude: -87.6 });

    const london = await askNear(() =>
      Promise.resolve(Response.json({ latitude: 51.5, longitude: -0.1 })),
    );
    expect(london).toBeNull();

    const htmlFallback = await askNear(() =>
      Promise.resolve(new Response('<!doctype html>', { status: 200 })),
    );
    expect(htmlFallback).toBeNull();

    expect(inUnitedStates({ latitude: 21.3, longitude: -157.8 })).toBe(true); // Hawaii
    expect(inUnitedStates({ latitude: 61.2, longitude: -149.9 })).toBe(true); // Alaska
    expect(inUnitedStates({ latitude: 18.4, longitude: -66.1 })).toBe(true); // Puerto Rico
  });

  it('keeps city zoom when home has a place close by, stays metro-local, and zooms out to 12 in sparse areas', () => {
    const sf = { latitude: 37.77, longitude: -122.42 };
    const oakland = { latitude: 37.8, longitude: -122.27 };
    const sanJose = { latitude: 37.35, longitude: -121.89 };
    const losAngeles = { latitude: 34.05, longitude: -118.24 };

    // Dense city: a pin is already within city zoom around home.
    expect(openingView(sf, [oakland, losAngeles])).toEqual({
      center: [sf.longitude, sf.latitude],
    });

    // Suburban: nothing right in town, one nearby within ~50 km, and far ones elsewhere:
    // frames home + the nearby one without zooming out to Los Angeles.
    const walnutCreek = { latitude: 37.9, longitude: -122.06 };
    const nearby = openingView(walnutCreek, [oakland, losAngeles]);
    expect(nearby).toEqual({
      bounds: [oakland.longitude, oakland.latitude, walnutCreek.longitude, walnutCreek.latitude],
    });

    // Sparse area: nothing within ~50 km, so frame home + the 12 nearest places (ignoring farther ones).
    const bozeman = { latitude: 45.68, longitude: -111.04 };
    const regional = Array.from({ length: 12 }, (_, i) => ({
      latitude: 40.7 + i * 0.2,
      longitude: -111.9,
    }));
    const miami = { latitude: 25.76, longitude: -80.19 };
    const sparse = openingView(bozeman, [...regional, miami]);
    expect(sparse).toHaveProperty('bounds');
    if (sparse && 'bounds' in sparse) {
      const [west, south, east, north] = sparse.bounds;
      expect(west).toBe(-111.9);
      expect(south).toBe(40.7);
      expect(east).toBe(bozeman.longitude);
      expect(north).toBe(bozeman.latitude);
    }

    // Approximate /near spot: always spans at least ~50 km around itself plus nearby places.
    const rough = openingView(sf, [oakland, sanJose], { approximate: true });
    expect(rough).toHaveProperty('bounds');
    if (rough && 'bounds' in rough) {
      const [, south, , north] = rough.bounds;
      expect(south).toBeCloseTo(sf.latitude - 0.45, 5);
      expect(north).toBeCloseTo(sf.latitude + 0.45, 5);
    }
  });
});
