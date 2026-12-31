import { reverseGeocodeStreet } from '@/lib/geocode';
import { siteOrigin } from '@/lib/site-origin';
import { stateCodeForName, stateNameFor } from '@/types/domain';

/**
 * A Google Maps link pasted for an address (anatol, 2026-12-31). A phone's
 * Share gives a short link, which only the club's own site can open for the
 * app (cloudflare/maps-link.ts): Google lets no other page read where it
 * goes. The long link behind it carries the place's name and usually its
 * address as words; a computer's has the name and the pin alone, and the
 * pin's street is looked up. Nothing is read from Google's own pages.
 */

/** What a link gave; '' for what it did not say. */
export interface LinkedPlace {
  name: string;
  street: string;
  city: string;
  /** Two letters. */
  state: string;
  postalCode: string;
}

const GOOGLE = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;
const SHORT = /^(?:maps\.app\.goo\.gl\/|(?:app\.)?goo\.gl\/maps\/)/;

/** The Google Maps link in what was pasted (the iPhone's Share adds words), or null. */
export function mapsLinkIn(text: string): string | null {
  for (const [found] of text.matchAll(
    /(?:https?:\/\/)?(?:[a-z]+\.)*(?:goo\.gl|google\.[a-z.]+)\/\S+/gi,
  )) {
    let url: URL;
    try {
      url = new URL(/^https?:/i.test(found) ? found : `https://${found}`);
    } catch {
      continue;
    }
    url.protocol = 'https:';
    const isMaps =
      SHORT.test(url.host + url.pathname) ||
      (GOOGLE.test(url.host) && (url.host.startsWith('maps.') || /^\/maps\b/.test(url.pathname)));
    if (isMaps) return url.href;
  }
  return null;
}

interface Pin {
  latitude: number;
  longitude: number;
}

const NUMBERS = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*\+?(-?\d{1,3}(?:\.\d+)?)\s*$/;
const DEGREES = /^[\d°'"”″′.\s]+[NS]\b/;
const PLUS_CODE = /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b,?\s*/i;
const STREET = /^\d+[a-z]?(?:-\d+)?\s/i;

function pinOf(latitude?: string, longitude?: string): Pin | null {
  return latitude && longitude
    ? { latitude: Number(latitude), longitude: Number(longitude) }
    : null;
}

function decoded(segment: string): string {
  const spaced = segment.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** "Name, 1 Main St, Davis, CA 95616, USA" in its parts; only a name when it has no US state. */
function partsOf(words: string): LinkedPlace {
  const parts = words
    .split(',')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (/^(?:united states(?: of america)?|usa?)$/i.test(parts.at(-1) ?? '')) parts.pop();
  const [, area = '', postalCode = ''] =
    /^(.*?)\s*(\d{5}(?:-\d{4})?)?$/.exec(parts.at(-1) ?? '') ?? [];
  const state = stateNameFor(area) ? area : (stateCodeForName(area) ?? '');
  let city = '';
  if (state && parts.length > 1) {
    parts.pop();
    city = parts.pop() ?? '';
  }
  // The last part that starts with a number: "24 Hour Fitness, 100 Main St".
  const at = parts.findLastIndex((part) => STREET.test(`${part} `));
  return {
    name: (at < 0 ? parts : parts.slice(0, at)).join(', '),
    street: at < 0 ? '' : parts.slice(at).join(', '),
    city,
    state: city ? state : '',
    postalCode: city ? postalCode : '',
  };
}

/** What a long link says itself, and its pin; null when it names no place. */
export function readMapsUrl(href: string): { place: LinkedPlace; pin: Pin | null } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const [, kind = '', rest = ''] = /^\/maps\/(place|search|dir)\/(.*)$/.exec(url.pathname) ?? [];
  const segments = rest.split('/').filter((s) => s && !s.startsWith('@') && !s.startsWith('data='));
  // Directions go to their last stop.
  const segment = kind === 'dir' ? segments.at(-1) : segments[0];
  const asked = ['q', 'query', 'destination', 'daddr']
    .map((name) => url.searchParams.get(name))
    .find(Boolean);
  const words = (segment ? decoded(segment) : (asked ?? '')).trim();
  if (!words) return null;

  const numbers = NUMBERS.exec(words);
  // The place's own pin. The "@" is only where the map was centered.
  const pinned = [...href.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)].at(-1);
  const pin = pinOf(pinned?.[1], pinned?.[2]) ?? pinOf(numbers?.[1], numbers?.[2]);
  const place = partsOf(numbers || DEGREES.test(words) ? '' : words.replace(PLUS_CODE, ''));
  return pin || Object.values(place).some(Boolean) ? { place, pin } : null;
}

async function longLink(link: string, signal: AbortSignal): Promise<string | null> {
  const url = new URL(link);
  if (!SHORT.test(url.host + url.pathname)) return link;
  const answer = await fetch(`${siteOrigin()}/maps-link?url=${encodeURIComponent(link)}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!answer.ok) return null;
  const body = (await answer.json()) as { url?: unknown };
  return typeof body.url === 'string' ? body.url : null;
}

/** The place a Google Maps link is for, or null when it cannot be read. Never throws. */
export async function placeFromMapsLink(
  link: string,
  signal: AbortSignal,
): Promise<LinkedPlace | null> {
  try {
    const long = await longLink(link, signal);
    const read = long ? readMapsUrl(long) : null;
    if (!read) return null;
    const { place, pin } = read;
    // Its own words are Google's; the pin's street is only for what they lack.
    if (!pin || place.city) return Object.values(place).some(Boolean) ? place : null;
    const near = await reverseGeocodeStreet(pin.latitude, pin.longitude, signal);
    if (!near) return place.name || place.street ? place : null;
    return {
      name: place.name,
      street: place.street || near.street,
      city: near.city,
      state: near.state,
      postalCode: near.zip ?? '',
    };
  } catch {
    return null;
  }
}
