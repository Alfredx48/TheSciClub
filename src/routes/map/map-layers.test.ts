import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/map', () => ({ MAP_FONT: 'Noto Sans Regular' }));

const {
  addIcon,
  addLayers,
  closeUpOf,
  fitSpread,
  LAYER_IDS,
  pick,
  SOURCES,
  STATE_SOURCES,
  STATES_APART_FROM,
  setHome,
  spreadOf,
  STREET_ZOOM,
} = await import('@/routes/map/map-layers');

/** A 2D context as iOS 15's Safari has it: no roundRect. */
function oldSafariPen() {
  const calls: string[] = [];
  const record =
    (name: string) =>
    (..._args: unknown[]) => {
      calls.push(name);
    };
  return {
    calls,
    pen: {
      scale: record('scale'),
      beginPath: record('beginPath'),
      moveTo: record('moveTo'),
      lineTo: record('lineTo'),
      arcTo: record('arcTo'),
      arc: record('arc'),
      rotate: () => undefined,
      translate: record('translate'),
      quadraticCurveTo: record('quadraticCurveTo'),
      closePath: record('closePath'),
      fill: record('fill'),
      stroke: record('stroke'),
      fillText: record('fillText'),
      createLinearGradient: () => ({ addColorStop: record('addColorStop') }),
      getImageData: () => ({ width: 68, height: 68, data: new Uint8ClampedArray(68 * 68 * 4) }),
      lineWidth: 1,
      fillStyle: '',
      strokeStyle: '',
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('Path2D', vi.fn());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the map's badges", () => {
  it('are drawn with paths, which iOS 15 can do, not roundRect', () => {
    const { pen, calls } = oldSafariPen();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      pen as unknown as CanvasRenderingContext2D,
    );
    const map = { hasImage: () => false, addImage: vi.fn() };
    for (const id of [
      'club-peer',
      'club-organization',
      'club-organization-chip',
      'club-home',
      'club-event-pin',
      'club-event-pin-counted',
    ]) {
      addIcon(map as never, id);
    }
    expect(map.addImage).toHaveBeenCalledTimes(6);
    expect(calls).toContain('arcTo');
    expect(calls).not.toContain('roundRect');
  });
});

describe("organizations' places", () => {
  function layersOf() {
    const added: { id: string; filter?: unknown; layout?: Record<string, unknown> }[] = [];
    const resolver: { ask?: (id: string) => void } = {};
    const map = {
      hasImage: () => false,
      addImage: vi.fn(),
      setMissingStyleImageResolver: (ask: (id: string) => void) => {
        resolver.ask = ask;
      },
      getSource: () => undefined,
      addSource: vi.fn(),
      getLayer: () => false,
      addLayer: (layer: (typeof added)[number]) => added.push(layer),
    };
    addLayers(map as never);
    return { added, resolver, map };
  }

  it('mark events with a pin whose tip is the place, a count in the head of a pin of many', () => {
    const { added } = layersOf();
    const layer = (id: string) => added.find((each) => each.id === id);
    expect(layer('club-events-one')?.layout).toMatchObject({
      'icon-image': 'club-event-pin',
      'icon-anchor': 'bottom',
    });
    expect(layer('club-events-many')?.layout).toMatchObject({
      'icon-image': 'club-event-pin-counted',
      'icon-anchor': 'bottom',
    });
    const count = layer('club-events-count') as { paint?: Record<string, unknown> } | undefined;
    expect(count?.paint?.['text-translate']).toEqual([0, -21]);
  });

  it('name their marks in gold on a dark map, with no bright glow round the letters', () => {
    const names = layersOf().added.filter((layer) => layer.id.endsWith('-name'));
    expect(names.length).toBeGreaterThanOrEqual(3);
    for (const layer of names) {
      const paint = (layer as { paint?: Record<string, unknown> }).paint;
      expect(paint?.['text-color']).toEqual([
        'case',
        ['global-state', 'dark'],
        '#e6c46a',
        '#102a4c',
      ]);
      expect(paint?.['text-halo-color']).toEqual([
        'case',
        ['global-state', 'dark'],
        'rgba(0,0,0,0.85)',
        'rgba(255,255,255,0.85)',
      ]);
    }
  });

  it("show each organization's type, and a count where places run together", () => {
    const badge = layersOf().added.find((layer) => layer.id === 'club-organizations');
    expect(badge?.layout?.['icon-image']).toEqual([
      'case',
      ['has', 'point_count'],
      'club-organization',
      ['concat', 'club-org-type-', ['coalesce', ['get', 'category'], 'none']],
    ]);
    expect(badge?.layout?.['text-field']).toEqual([
      'case',
      ['has', 'point_count'],
      ['to-string', ['get', 'count']],
      '',
    ]);
  });

  it('ring an organization’s other places only once places stop running together', () => {
    const { added, map } = layersOf();
    const rings = added.filter((layer) => layer.id.startsWith('club-organization-focus'));
    expect(rings.map((layer) => (layer as { minzoom?: number }).minzoom)).toEqual([10, 10]);
    const source = map.addSource.mock.calls.find(([id]) => id === 'club-organizations');
    expect(source?.[1]).toMatchObject({ clusterMaxZoom: 9 });
  });

  it('count several organizations at one point on a chip, above their badge', () => {
    const { added } = layersOf();
    const ids = added.map((layer) => layer.id);
    const chip = added.find((layer) => layer.id === 'club-organizations-count');
    expect(ids.indexOf('club-organizations-count')).toBeGreaterThan(
      ids.indexOf('club-organizations'),
    );
    expect(chip?.filter).toEqual([
      'all',
      ['!', ['has', 'point_count']],
      ['>', ['get', 'count'], 1],
    ]);
    expect(chip?.layout?.['icon-image']).toBe('club-organization-chip');
    expect(chip?.layout?.['text-field']).toEqual(['to-string', ['get', 'count']]);
  });

  it('draw a type when MapLibre asks for it again, after a theme change', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      oldSafariPen().pen as unknown as CanvasRenderingContext2D,
    );
    const { resolver, map } = layersOf();
    map.addImage.mockClear();
    resolver.ask?.('club-org-type-veterans');
    expect(map.addImage).toHaveBeenCalledWith('club-org-type-veterans', expect.anything(), {
      pixelRatio: 4,
    });
  });
});

describe('your city', () => {
  function fakeMap() {
    const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    const layers: string[] = [];
    return {
      layers,
      sources,
      hasImage: () => true,
      addImage: vi.fn(),
      setMissingStyleImageResolver: vi.fn(),
      getSource: (id: string) => sources.get(id),
      addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
      getLayer: (id: string) => layers.includes(id),
      addLayer: (layer: { id: string }) => layers.push(layer.id),
    };
  }

  it('is a house on the map, under every pin so they stay tappable', () => {
    const map = fakeMap();
    addLayers(map as never);
    expect(map.layers[0]).toBe('club-home');
    expect(map.layers).toContain('club-events-one');
  });

  it('sits at the home city, and goes when there is none', () => {
    const map = fakeMap();
    addLayers(map as never);
    const home = map.sources.get('club-home');
    setHome(map as never, [-122.27, 37.8]);
    expect(home?.setData).toHaveBeenLastCalledWith({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-122.27, 37.8] },
          properties: {},
        },
      ],
    });
    setHome(map as never, null);
    expect(home?.setData).toHaveBeenLastCalledWith({ type: 'FeatureCollection', features: [] });
  });
});

describe('one look for every pin', () => {
  it('draws events and organizations the same whether exact or at a city middle', () => {
    const added: unknown[] = [];
    const map = {
      hasImage: () => true,
      addImage: vi.fn(),
      setMissingStyleImageResolver: vi.fn(),
      getSource: () => undefined,
      addSource: vi.fn(),
      getLayer: () => false,
      addLayer: (layer: unknown) => added.push(layer),
    };
    addLayers(map as never);
    const drawn = JSON.stringify(added);
    // The sheet says "Approximate location"; the pin does not change for it.
    expect(drawn).not.toContain('exact');
    expect(drawn).not.toContain('club-organization-ring');
  });
});

describe('spreadOf (the owner, 2026-10-28)', () => {
  it('is the bounds of places apart', () => {
    expect(
      spreadOf([
        [-122.27, 37.8],
        [-121.89, 37.34],
      ]),
    ).toEqual([
      [-122.27, 37.34],
      [-121.89, 37.8],
    ]);
  });

  it('is null for one place, or several at one point', () => {
    expect(spreadOf([[-122.27, 37.8]])).toBeNull();
    expect(
      spreadOf([
        [-122.27, 37.8],
        [-122.27, 37.8],
      ]),
    ).toBeNull();
  });
});

describe('a place reached from far out (the owner, 2026-10-31)', () => {
  const hit = (properties: Record<string, unknown>, source = SOURCES.organizations) =>
    ({
      source,
      properties,
      // Rounded to its tile, as MapLibre hands back at zoom 2.5.
      geometry: { type: 'Point', coordinates: [-73.2239, 44.4729] },
    }) as never;

  it('goes to the true point, not the rounded one', async () => {
    const target = await closeUpOf(
      { getZoom: () => 2.5 } as never,
      hit({ exact: true, longitude: -73.2191474, latitude: 44.4753549 }),
    );
    expect(target).toEqual({ center: [-73.2191474, 44.4753549], zoom: STREET_ZOOM });
  });

  it('finds a lone place drawn at state level', async () => {
    const target = await closeUpOf(
      { getZoom: () => 2.5 } as never,
      hit({ exact: true, longitude: -73.2, latitude: 44.4 }, STATE_SOURCES.organizations),
    );
    expect(target?.zoom).toBe(STREET_ZOOM);
  });
});

describe("a state's bubble", () => {
  const bounds = { west: -124, south: 32.5, east: -114, north: 42 };
  const bubble = {
    source: STATE_SOURCES.organizations,
    properties: { key: 'state:CA', count: 71, point_count: 40, ...bounds },
  } as never;

  it('fits the whole state when tapped, and needs the zoom that opens it', async () => {
    const picked = await pick({} as never, [bubble], [-120, 37]);
    expect(picked.spread).toEqual([
      [-124, 32.5],
      [-114, 42],
    ]);
    expect(picked.atLeast).toBe(STATES_APART_FROM);
  });

  it('goes no further out than opens it, on a screen too small to fit it', () => {
    const map = {
      cameraForBounds: () => ({ center: [-119, 37], zoom: 3.9 }),
      easeTo: vi.fn(),
      fitBounds: vi.fn(),
    };
    fitSpread(
      map as never,
      [
        [-124, 32.5],
        [-114, 42],
      ],
      STATES_APART_FROM,
    );
    expect(map.easeTo).toHaveBeenCalledWith({ center: [-119, 37], zoom: STATES_APART_FROM });
    expect(map.fitBounds).not.toHaveBeenCalled();
  });

  it('fits normally where the state fits past that zoom', () => {
    const map = {
      cameraForBounds: () => ({ center: [-119, 37], zoom: 5.7 }),
      easeTo: vi.fn(),
      fitBounds: vi.fn(),
    };
    fitSpread(
      map as never,
      [
        [-124, 32.5],
        [-114, 42],
      ],
      STATES_APART_FROM,
    );
    expect(map.fitBounds).toHaveBeenCalled();
    expect(map.easeTo).not.toHaveBeenCalled();
  });
});

describe('the two sets of layers', () => {
  it('hands over at one zoom, with nothing drawn twice or missing', () => {
    const added: { id: string; minzoom?: number; maxzoom?: number }[] = [];
    const map = {
      hasImage: () => false,
      addImage: vi.fn(),
      setMissingStyleImageResolver: vi.fn(),
      getSource: () => undefined,
      addSource: vi.fn(),
      getLayer: () => undefined,
      addLayer: (layer: (typeof added)[number]) => added.push(layer),
    };
    addLayers(map as never);
    for (const id of Object.values(LAYER_IDS).flat()) {
      const layer = added.find((each) => each.id === id);
      expect(layer).toBeDefined();
      if (id.endsWith('-states') || id === 'club-events-state-name') {
        expect(layer?.maxzoom).toBe(STATES_APART_FROM);
      } else expect(layer?.minzoom).toBe(STATES_APART_FROM);
    }
  });
});
