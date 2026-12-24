import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';
import stateLines from './data/state-lines.json';

/**
 * The map, drawn like a trail map: shaded hills, forests, parks and state lines. The club's
 * own map covers the United States only, so this one draws OpenFreeMap's, which covers the
 * world, over the heights of Mapzen's terrain tiles (vite.wiki.config.ts lets both in).
 */
const FROM = 'https://tiles.openfreemap.org';
const HEIGHTS = 'https://elevation-tiles-prod.s3.amazonaws.com';
const EARTH = '#ece7d3';
const WATER = '#5fb4d9';
const FOREST = '#9ccf95';
const GRASS = '#d3e6b0';
const PARK = '#7dbd7c';
const STATE = '#5f5340';
// The land's own names are quiet, so that the pins and theirs stand out.
const INK = '#6b675c';
const HALO = 'rgba(247, 246, 242, 0.75)';

const is = (key: string, ...values: string[]): ExpressionSpecification => [
  'match',
  ['get', key],
  values,
  true,
  false,
];
const byZoom = (...stops: number[]): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  ...(stops as [number, number]),
];
const NAME: ExpressionSpecification = ['coalesce', ['get', 'name_en'], ['get', 'name']];
const ON_LAND: ExpressionSpecification = ['!=', ['get', 'maritime'], 1];

const land = (
  id: string,
  layer: string,
  color: string,
  filter?: FilterSpecification,
  opacity: ExpressionSpecification | number = 1,
): LayerSpecification => ({
  id,
  type: 'fill',
  source: 'world',
  'source-layer': layer,
  ...(filter && { filter }),
  paint: { 'fill-color': color, 'fill-antialias': false, 'fill-opacity': opacity },
});

const road = (
  id: string,
  classes: string[],
  minzoom: number,
  widths: number[],
  color = '#fff',
): LayerSpecification => ({
  id,
  type: 'line',
  source: 'world',
  'source-layer': 'transportation',
  minzoom,
  filter: is('class', ...classes),
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': color, 'line-width': byZoom(...widths) },
});

interface Label {
  filter: FilterSpecification;
  zooms: [from: number, to: number];
  sizes: number[];
  color?: string;
  capitals?: boolean;
}

const label = (id: string, { filter, zooms, sizes, color, capitals }: Label) =>
  ({
    id,
    type: 'symbol',
    source: 'world',
    'source-layer': 'place',
    minzoom: zooms[0],
    maxzoom: zooms[1],
    filter,
    layout: {
      'text-field': NAME,
      'text-font': ['Noto Sans Regular'],
      'text-size': byZoom(...sizes),
      'text-max-width': 8,
      'symbol-sort-key': ['get', 'rank'],
      ...(capitals && { 'text-transform': 'uppercase', 'text-letter-spacing': 0.1 }),
    },
    paint: { 'text-color': color ?? INK, 'text-halo-color': HALO, 'text-halo-width': 1.1 },
  }) satisfies LayerSpecification;

export const MAP_STYLE: StyleSpecification = {
  version: 8,
  glyphs: `${FROM}/fonts/{fontstack}/{range}.pbf`,
  sources: {
    world: { type: 'vector', url: `${FROM}/planet` },
    relief: {
      type: 'raster',
      tiles: [`${FROM}/natural_earth/ne2sr/{z}/{x}/{y}.png`],
      tileSize: 256,
      maxzoom: 6,
    },
    heights: {
      type: 'raster-dem',
      tiles: [`${HEIGHTS}/terrarium/{z}/{x}/{y}.png`],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 13,
      attribution:
        '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain: Mapzen</a>',
    },
    // Natural Earth's (public domain): OpenFreeMap has no state lines this far out.
    'state-lines': {
      type: 'geojson',
      data: stateLines,
    },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': EARTH } },
    // From afar, the green and the sand of the land itself.
    {
      id: 'relief',
      type: 'raster',
      source: 'relief',
      maxzoom: 9,
      paint: {
        'raster-opacity': byZoom(5, 0.95, 9, 0),
        'raster-saturation': 0.2,
        'raster-brightness-min': 0.05,
        'raster-contrast': 0.12,
      },
    },
    land('forest', 'landcover', FOREST, is('class', 'wood'), byZoom(4, 0.45, 9, 0.85)),
    land('grass', 'landcover', GRASS, is('class', 'grass', 'farmland', 'wetland'), 0.7),
    land('sand', 'landcover', '#efe6c6', is('class', 'sand')),
    land('ice', 'landcover', '#fff', is('class', 'ice')),
    {
      id: 'parks',
      type: 'fill',
      source: 'world',
      'source-layer': 'park',
      paint: { 'fill-color': PARK, 'fill-opacity': byZoom(4, 0.4, 10, 0.55) },
    },
    {
      id: 'hills',
      type: 'hillshade',
      source: 'heights',
      paint: {
        'hillshade-exaggeration': byZoom(3, 0.35, 8, 0.55, 14, 0.4),
        'hillshade-shadow-color': '#4b5a3c',
        'hillshade-highlight-color': '#fffbe8',
        'hillshade-accent-color': '#7a7a52',
      },
    },
    land('water', 'water', WATER, ['!=', ['get', 'brunnel'], 'tunnel']),
    {
      id: 'rivers',
      type: 'line',
      source: 'world',
      'source-layer': 'waterway',
      minzoom: 7,
      paint: { 'line-color': WATER, 'line-width': byZoom(7, 0.6, 14, 2.5) },
    },
    road('streets', ['minor', 'service', 'track', 'path'], 12, [12, 0.5, 17, 8]),
    road('roads-edge', ['secondary', 'tertiary'], 9, [9, 1.2, 17, 14], '#d8d5cc'),
    road('roads', ['secondary', 'tertiary'], 9, [9, 0.6, 17, 12]),
    road('main-edge', ['primary', 'trunk'], 7, [7, 1.4, 17, 18], '#d3cfc4'),
    road('main', ['primary', 'trunk'], 7, [7, 0.7, 17, 16]),
    road('highways-edge', ['motorway'], 5, [5, 1, 8, 2.6, 17, 22], '#b9762c'),
    road('highways', ['motorway'], 5, [5, 0.5, 8, 1.5, 17, 19], '#f3b25c'),
    {
      id: 'states-from-afar',
      type: 'line',
      source: 'state-lines',
      minzoom: 1,
      maxzoom: 3,
      paint: { 'line-color': STATE, 'line-width': 0.8 },
    },
    {
      id: 'states',
      type: 'line',
      source: 'world',
      'source-layer': 'boundary',
      minzoom: 3,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ON_LAND],
      paint: {
        'line-color': STATE,
        'line-width': byZoom(3, 1.3, 5, 1.8, 10, 2.4),
      },
    },
    {
      id: 'countries',
      type: 'line',
      source: 'world',
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ON_LAND],
      paint: { 'line-color': '#4f4636', 'line-width': byZoom(1, 0.8, 5, 2.2, 10, 3) },
    },
    {
      id: 'water-names',
      type: 'symbol',
      source: 'world',
      'source-layer': 'water_name',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': NAME,
        'text-font': ['Noto Sans Italic'],
        'text-size': byZoom(0, 10, 8, 14),
        'text-max-width': 6,
      },
      paint: { 'text-color': '#2f6c90', 'text-halo-color': '#8fcbe5', 'text-halo-width': 0.8 },
    },
    {
      id: 'road-names',
      type: 'symbol',
      source: 'world',
      'source-layer': 'transportation_name',
      minzoom: 12,
      layout: {
        'text-field': NAME,
        'text-font': ['Noto Sans Regular'],
        'text-size': 12,
        'symbol-placement': 'line',
      },
      paint: { 'text-color': '#77726a', 'text-halo-color': '#fff', 'text-halo-width': 1.3 },
    },
    label('towns', {
      filter: is('class', 'town', 'village', 'suburb'),
      zooms: [9, 17],
      sizes: [9, 11.5, 14, 15],
    }),
    label('state-names', {
      filter: is('class', 'state'),
      zooms: [3.4, 8],
      sizes: [3.4, 9.5, 7, 14],
      color: '#7a7058',
      capitals: true,
    }),
    label('cities', {
      filter: is('class', 'city'),
      zooms: [4.5, 16],
      sizes: [4.5, 11.5, 12, 18],
    }),
    label('country-names', {
      filter: is('class', 'country'),
      zooms: [1, 7],
      sizes: [1, 10, 5, 16],
    }),
  ],
};
