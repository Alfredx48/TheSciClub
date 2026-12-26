// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cityInLocation, mapsUrl, placeLine, tidyLocation, venueName } from '@/routes/events/place';

/**
 * Every `location` string in here is a real one from the ingested feeds, not an
 * invented shape. The failures this replaces were all in real data.
 */

describe('venueName', () => {
  it('takes the name in front of a street number', () => {
    expect(
      venueName('Archer Bicycle 431 13th Street Oakland, California, 94607 United States'),
    ).toBe('Archer Bicycle');
  });

  it('takes the name in front of a comma', () => {
    expect(
      venueName('DeLaveaga County Park Archery Range, 141 Brookwood Dr, Santa Cruz, CA 95065'),
    ).toBe('DeLaveaga County Park Archery Range');
  });

  it('drops a plus code', () => {
    expect(venueName('QG9J+VH6 Golden Gate Park, San Francisco, CA')).toBe('Golden Gate Park');
  });

  it('drops a suite number', () => {
    expect(
      venueName(
        'Bay Area Outreach and Recreation Program 3075 Adeline Street, Suite 200 Berkeley, CA 94703-2578',
      ),
    ).toBe('Bay Area Outreach and Recreation Program');
  });

  it('finds no name in a bare street address', () => {
    expect(venueName('200 E Santa Clara St, San Jose, CA 95113')).toBeNull();
  });

  it('finds no name in nothing', () => {
    expect(venueName('')).toBeNull();
    expect(venueName(null)).toBeNull();
  });
});

describe('tidyLocation', () => {
  it('keeps the street when there is no venue name to find', () => {
    // The floor. Returning null for these rendered six real events with no
    // location at all, which is worse than the address being untidy.
    expect(tidyLocation('1720 Eighth St, Berkeley, CA 94710')).toBe('1720 Eighth St, Berkeley');
  });

  it('sheds the country and then the state behind it', () => {
    expect(tidyLocation('6 Medical Plaza Drive Roseville, California, 95661 United States')).toBe(
      '6 Medical Plaza Drive Roseville',
    );
  });
});

describe('placeLine', () => {
  it('pairs the venue with the city', () => {
    expect(
      placeLine({
        location: 'Archer Bicycle 431 13th Street Oakland, California, 94607 United States',
        city: 'Oakland',
        format: 'in_person',
      }),
    ).toBe('Archer Bicycle, Oakland');
  });

  it('does not print the city twice', () => {
    // The card already showed a geocoded "Oakland" on the line above, and the
    // raw address ends in another one. Both were rendered.
    const line = placeLine({
      location: 'Movement San Francisco  924 Mason St, San Francisco, CA 94129',
      city: 'San Francisco',
      format: 'in_person',
    });
    expect(line).toBe('Movement San Francisco');
    expect(line?.match(/San Francisco/g)).toHaveLength(1);
  });

  it('says nothing for an online event with no venue', () => {
    // 47 of the 124 ingested events. The format badge answers this already, and
    // inventing a location line for them would be wrong rather than empty.
    expect(placeLine({ location: '', city: null, format: 'online' })).toBeNull();
  });

  it('points at the source for an in-person event with no venue', () => {
    // 42 events, every one of which has a url. Saying nothing made them look
    // identical to the online ones minus a badge.
    expect(placeLine({ location: '', city: null, format: 'in_person' })).toBe(
      'Location on the organizer’s page',
    );
  });

  it('treats an unclassified event as one with somewhere to be', () => {
    expect(placeLine({ location: '', city: null, format: null })).toBe(
      'Location on the organizer’s page',
    );
  });

  it('treats hybrid as having a physical leg', () => {
    // Hybrid is reachable from a chair *and* from a room. The room is unknown,
    // which is not the same as there not being one.
    expect(placeLine({ location: '', city: null, format: 'hybrid' })).toBe(
      'Location on the organizer’s page',
    );
  });

  it('reads the city from the address when none is on file', () => {
    // BlazeSports' Wheelchair Basketball showed only the church (2026-10-23).
    expect(
      placeLine({
        location:
          'St. James United Methodist Church, 4400 Peachtree Dunwoody Rd NE, Atlanta, GA 30342',
        city: null,
        format: 'in_person',
      }),
    ).toBe('St. James United Methodist Church, Atlanta');
  });

  it('falls back to the city when that is all there is', () => {
    expect(placeLine({ location: '', city: 'Berkeley', format: 'in_person' })).toBe('Berkeley');
  });
});

describe('cityInLocation', () => {
  it('takes the city after a street, past a suite, before a state', () => {
    expect(cityInLocation('Vista Yoga, 2836 Lavista Rd, Unit D, Decatur, GA 30033')).toBe(
      'Decatur',
    );
    expect(
      cityInLocation('Mill Springs Academy, 13660 New Providence Road, Alpharetta, Georgia'),
    ).toBe('Alpharetta');
    expect(cityInLocation('955 Harbor Island Dr, San Diego, CA 92101, USA')).toBe('San Diego');
  });

  it('is null when no street comes before it', () => {
    expect(cityInLocation('St. James United Methodist Church')).toBeNull();
    expect(cityInLocation('CSUS, The Welcome Center, Sacramento, CA')).toBeNull();
    expect(
      cityInLocation("Gino's Pizza 1761 Monterey Street San Luis Obispo, CA, 93401 United States"),
    ).toBeNull();
    expect(cityInLocation('')).toBeNull();
  });
});

describe('mapsUrl', () => {
  const query = (url: string | null) => (url ? new URL(url).searchParams.get('query') : null);

  it('searches Google Maps for the whole address, as the feed wrote it', () => {
    const url = mapsUrl({
      location: 'Archer Bicycle 431 13th Street Oakland, California, 94607 United States',
      city: 'Oakland',
      state: 'CA',
    });
    expect(url?.startsWith('https://www.google.com/maps/search/?api=1&query=')).toBe(true);
    expect(query(url)).toBe(
      'Archer Bicycle 431 13th Street Oakland, California, 94607 United States',
    );
  });

  it('adds the city and state when the address lacks them', () => {
    expect(query(mapsUrl({ location: '141 Brookwood Dr', city: 'Santa Cruz', state: 'CA' }))).toBe(
      '141 Brookwood Dr, Santa Cruz, CA',
    );
    expect(query(mapsUrl({ location: '141 Brookwood Dr', city: null, state: 'CA' }))).toBe(
      '141 Brookwood Dr',
    );
  });

  // Most imported events: no address, only the city the page shows.
  it('finds the city when there is no address', () => {
    expect(query(mapsUrl({ location: '', city: 'Oakland', state: 'CA' }))).toBe('Oakland, CA');
    expect(
      query(mapsUrl({ location: 'https://zoom.us/j/123', city: 'Oakland', state: null })),
    ).toBe('Oakland');
  });

  it('has nothing to find with no address and no city', () => {
    expect(mapsUrl({ location: '   ', city: null, state: null })).toBeNull();
    expect(mapsUrl({ location: 'https://zoom.us/j/123', city: null, state: 'CA' })).toBeNull();
  });
});

describe('placeLine with a state (the owner, 2026-10-27)', () => {
  it('writes the city with its state', () => {
    expect(
      placeLine({ location: 'Independence Pool', city: 'San Jose', state: 'CA', format: null }),
    ).toBe('Independence Pool, San Jose, CA');
    expect(placeLine({ location: '', city: 'Oakland', state: 'CA', format: 'in_person' })).toBe(
      'Oakland, CA',
    );
  });

  it('adds only the state to an address that has the city but not the state', () => {
    expect(
      placeLine({ location: '1 Main St, San Jose', city: 'San Jose', state: 'CA', format: null }),
    ).toBe('1 Main St, San Jose, CA');
    expect(
      placeLine({
        location: '1 Main St, San Jose, CA 95112',
        city: 'San Jose',
        state: 'CA',
        format: null,
      }),
    ).toBe('1 Main St, San Jose, CA');
  });
});
