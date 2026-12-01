import { describe, expect, it } from 'vitest';
import {
  changedFields,
  driveOf,
  type EquipmentRow,
  missingFields,
  priceRange,
  sortEquipment,
} from '@/lib/equipment';

const blank = (over: Partial<EquipmentRow>): EquipmentRow => ({
  id: 'EQ-1',
  category_id: 'racing-handcycle',
  manufacturer: 'M',
  model: 'X',
  price_usd: null,
  prices_checked_on: null,
  photo_path: null,
  hidden_at: null,
  updated_at: '',
  sub_type: '',
  propulsion: 'arm-powered',
  e_assist: 'no',
  motor: '',
  battery: '',
  top_speed: '',
  range_text: '',
  price: '',
  currency: '',
  price_source: '',
  weight_kg: '',
  weight_lb: '',
  length_text: '',
  width_text: '',
  height_text: '',
  seat_height: '',
  wheel_size: '',
  gearing: '',
  brakes: '',
  frame: '',
  max_rider_weight: '',
  suits: '',
  transport: '',
  country: '',
  product_url: '',
  source_urls: '',
  notes: '',
  summary: '',
  photo_alt: '',
  photo_found_at: '',
  ...over,
});

describe('the equipment wiki', () => {
  it('asks about a motor only of a product that has one, and counts either weight', () => {
    expect(missingFields(blank({ weight_lb: '24' }))).not.toContain('Motor');
    expect(missingFields(blank({ weight_lb: '24' }))).not.toContain('Weight (kg)');
    expect(missingFields(blank({ e_assist: 'optional' }))).toEqual(
      expect.arrayContaining(['Motor', 'Battery', 'Range']),
    );
    expect(missingFields(blank({ price_usd: 900 }))).not.toContain('Price');
  });

  it('gives a range only over what has a price', () => {
    expect(priceRange([{ priceUsd: null }])).toBeNull();
    expect(priceRange([{ priceUsd: 2099 }, { priceUsd: null }, { priceUsd: 10295 }])).toBe(
      '$2,099 – $10,295',
    );
  });

  it('sorts by price with the unpriced last either way, and names how each moves', () => {
    const items = [
      { manufacturer: 'B', model: 'x', priceUsd: null },
      { manufacturer: 'A', model: 'y', priceUsd: 9000 },
      { manufacturer: 'C', model: 'z', priceUsd: 2000 },
    ];
    expect(sortEquipment(items, 'price-low').map((i) => i.priceUsd)).toEqual([2000, 9000, null]);
    expect(sortEquipment(items, 'price-high').map((i) => i.priceUsd)).toEqual([9000, 2000, null]);
    expect(sortEquipment(items, 'maker').map((i) => i.manufacturer)).toEqual(['A', 'B', 'C']);
    expect(['arm-powered', 'arm + e-assist', 'power (motor only)', 'mixed'].map(driveOf)).toEqual([
      'manual',
      'e-assist',
      'motor',
      'mixed',
    ]);
  });

  it('sends only what changed, so a save names only those fields', () => {
    expect(
      changedFields(
        { model: 'A', price_usd: null, notes: '' },
        { model: 'A', price_usd: null, notes: 'x' },
      ),
    ).toEqual({ notes: 'x' });
  });
});
