import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapsLinkIn, placeFromMapsLink, readMapsUrl } from '@/lib/maps-link';

afterEach(() => {
  vi.unstubAllGlobals();
});

const read = (words: string, rest = '') =>
  readMapsUrl(`https://www.google.com/maps/place/${words}/${rest}`)?.place;

// The shapes Google's links have: phones, computers, dropped pins, directions.
describe('a Google Maps link', () => {
  it('is found among the words a phone shares, and nothing else is taken for one', () => {
    expect(mapsLinkIn('Civic Center Park\nhttps://maps.app.goo.gl/5WehsTK1H9RUhdc6A')).toBe(
      'https://maps.app.goo.gl/5WehsTK1H9RUhdc6A',
    );
    expect(mapsLinkIn('maps.google.com/?q=Davis')).toBe('https://maps.google.com/?q=Davis');
    for (const other of [
      '666 Bellevue Ave, Oakland',
      'https://goo.gl/abcd',
      'https://www.google.com/search?q=maps',
      'https://google.com.evil.example/maps/place/x',
    ])
      expect(mapsLinkIn(other)).toBeNull();
  });

  it('gives the name, street, city, state and ZIP code its words have', () => {
    expect(read('24+Hour+Fitness,+100+Main+St,+Suite+2,+Davis,+CA+95616,+USA')).toEqual({
      name: '24 Hour Fitness',
      street: '100 Main St, Suite 2',
      city: 'Davis',
      state: 'CA',
      postalCode: '95616',
    });
    expect(read('Civic+Center+Park,+Davis,+CA+95616')).toMatchObject({
      name: 'Civic Center Park',
      street: '',
      city: 'Davis',
    });
    expect(read('CRRF%2B8H3+Boat+Ramp,+Davis,+CA')).toMatchObject({ name: 'Boat Ramp' });
    expect(
      readMapsUrl(
        'https://www.google.com/maps/dir/Home/100+Main+St,+Davis,+CA+95616/@38.5,-121.7,17z',
      )?.place,
    ).toMatchObject({ name: '', street: '100 Main St', city: 'Davis' });
  });

  it('takes the place’s own pin, never the middle of the map on screen', () => {
    expect(
      readMapsUrl(
        'https://www.google.com/maps/place/Trailhead/@36.1,-112.1,942m/data=!3m2!8m2!3d36.1597381!4d-112.7093058',
      )?.pin,
    ).toEqual({ latitude: 36.1597381, longitude: -112.7093058 });
    expect(readMapsUrl('https://www.google.com/maps/search/36.5,+-112.25?entry=tts')).toEqual({
      place: { name: '', street: '', city: '', state: '', postalCode: '' },
      pin: { latitude: 36.5, longitude: -112.25 },
    });
    expect(readMapsUrl('https://www.google.com/maps/@36.1,-112.1,15z')).toBeNull();
  });

  it('opens a short link through the site, and looks the pin’s street up only when the link has none', async () => {
    const asked: string[] = [];
    let long = '';
    vi.stubGlobal('fetch', (input: string) => {
      asked.push(new URL(input).host + new URL(input).pathname);
      return Promise.resolve(
        Response.json(
          input.includes('/maps-link?')
            ? { url: long }
            : {
                address: {
                  house_number: '800',
                  road: 'Potter Street',
                  city: 'Berkeley',
                  state: 'California',
                  postcode: '94710',
                  country_code: 'us',
                },
              },
        ),
      );
    });
    const place = () =>
      placeFromMapsLink('https://maps.app.goo.gl/5WehsTK1H9RUhdc6A', new AbortController().signal);

    long = 'https://maps.google.com/?q=Gym,+1+Main+St,+Davis,+CA+95616&ftid=0x1:0x2';
    expect(await place()).toMatchObject({ name: 'Gym', street: '1 Main St', city: 'Davis' });
    expect(asked).toHaveLength(1);

    long =
      'https://www.google.com/maps/place/Ironworks/@37.8,-122.2,17z/data=!8m2!3d37.85!4d-122.29';
    expect(await place()).toEqual({
      name: 'Ironworks',
      street: '800 Potter Street',
      city: 'Berkeley',
      state: 'CA',
      postalCode: '94710',
    });
    expect(asked.at(-1)).toBe('nominatim.openstreetmap.org/reverse');
  });
});
