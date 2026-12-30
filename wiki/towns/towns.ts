import { US_STATES } from '@/types/domain';
import type { Spot } from '../near';
import { fileOf, keyOf } from './key';

/** Somewhere that was typed into the search: a town, a county, a park or a zip code. */
export interface Town {
  city: string;
  /** Its code, in the United States and Canada. */
  region?: string;
  /** As the map's places have it: "USA", "UK", "France". */
  country: string;
  latitude: number;
  longitude: number;
  people: number;
}

/** What people call some of them, and what is no town. */
const CALLED: Readonly<Record<string, string>> = {
  nyc: 'new york city',
  'new york new york': 'new york city',
  'new york ny': 'new york city',
  manhattan: 'manhattan ny',
  sf: 'san francisco',
  la: 'los angeles',
  dc: 'washington dc',
  philly: 'philadelphia',
  vegas: 'las vegas',
  'bay area': 'oakland ca',
  'sf bay area': 'oakland ca',
  'san francisco bay area': 'oakland ca',
  'lake tahoe': 'south lake tahoe',
  tahoe: 'south lake tahoe',
  vail: 'vail co',
};
const LEFT_OUT = /^(?:near|nearby|in|around|close to|at) /;
const STATES: Readonly<Record<string, string>> = Object.fromEntries(
  US_STATES.map(([code, name]) => [code, keyOf(name)]),
);
const PROVINCES: Readonly<Record<string, string>> = {
  AB: 'alberta',
  BC: 'british columbia',
  MB: 'manitoba',
  NB: 'new brunswick',
  NL: 'newfoundland and labrador',
  NS: 'nova scotia',
  NT: 'northwest territories',
  NU: 'nunavut',
  ON: 'ontario',
  PE: 'prince edward island',
  QC: 'quebec',
  SK: 'saskatchewan',
  YT: 'yukon',
};
const OWN_NAMES: Readonly<Record<string, readonly string[]>> = {
  US: ['usa', 'us', 'united states', 'america'],
  GB: ['uk', 'united kingdom', 'great britain', 'england', 'scotland', 'wales'],
};
const countries = new Intl.DisplayNames(['en'], { type: 'region' });
const countryOf = (code: string) =>
  code === 'US' ? 'USA' : code === 'GB' ? 'UK' : (countries.of(code) ?? code);

/** Below this a town only counts where its state is given too, or nothing else has that name. */
const SMALL = 5000;

interface Line extends Town {
  key: string;
  code: string;
}

function read(text: string): Line[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [key = '', city = '', region = '', code = '', latitude, longitude, people] =
        line.split('|');
      return {
        key,
        city,
        ...(region && { region }),
        code,
        country: countryOf(code),
        latitude: Number(latitude),
        longitude: Number(longitude),
        people: Number(people),
      };
    });
}

/** Whether "CA", "California" or "California USA" is where it is. */
function isIn({ region, code }: Line, rest: string): boolean {
  const own = [...(OWN_NAMES[code] ?? []), keyOf(countryOf(code)), code.toLowerCase()];
  const state = code === 'US' ? STATES : PROVINCES;
  const regions = region ? [region.toLowerCase(), ...(state[region] ? [state[region]] : [])] : [];
  return [...own, ...regions, ...regions.flatMap((one) => own.map((c) => `${one} ${c}`))].includes(
    rest,
  );
}

const inAmerica = ({ latitude, longitude }: Spot) =>
  latitude > 18 && latitude < 72 && longitude < -66 && longitude > -170;

/**
 * Which of several with one name is meant: the larger, but nearer ones and those of the visitor's
 * side of the ocean count for more. Birmingham is in Alabama for an American.
 */
function weight(town: Line, near: Spot | null): number {
  const from = near ?? { latitude: 39, longitude: -98 };
  const across = Math.cos((town.latitude * Math.PI) / 180);
  const far = Math.hypot(town.latitude - from.latitude, (town.longitude - from.longitude) * across);
  const same = (town.code === 'US') === inAmerica(from) ? 0.5 : 0;
  return Math.log10(town.people + 10) - Math.min(1.5, far / 40) + same;
}

const loaded = new Map<string, Promise<Line[]>>();
async function load(file: string): Promise<Line[]> {
  const known = loaded.get(file);
  if (known) return known;
  const coming = fetch(`/towns/${file}.txt`).then(async (answer) => {
    if (!answer.ok) throw new Error(`No towns: ${answer.status}`);
    return read(await answer.text());
  });
  loaded.set(file, coming);
  // Without a connection it is asked for again the next time.
  coming.catch(() => loaded.delete(file));
  return coming;
}

/**
 * The place these words name, or null. `taken` says that they are part of the name of somebody on
 * the map: then a small town of that name is not what is meant.
 */
export async function townCalled(
  words: string,
  near: Spot | null,
  taken: boolean,
): Promise<Town | null> {
  const typed = keyOf(words).replace(LEFT_OUT, '');
  const zip = /(?:^| )(\d{5})(?: \d{4})?$/.exec(typed)?.[1];
  if (zip) return (await load(zip.charAt(0))).find(({ key }) => key === zip) ?? null;
  const asked = CALLED[typed] ?? typed;
  if (asked.length < 3) return null;
  const lines = await load(fileOf(asked));
  const each = asked.split(' ');
  const best = (found: readonly Line[]) =>
    found.toSorted((a, b) => weight(b, near) - weight(a, near))[0];
  const whole = best(lines.filter(({ key }) => key === asked));
  // "San" and "Long" are towns too, but whoever types them is on the way to San Diego and Long Beach.
  const longer = best(
    lines.filter(({ key }) => key.startsWith(`${asked} `) && !key.endsWith(' county')),
  );
  const heavier = whole && longer && weight(longer, near) > weight(whole, near) + 0.5;
  if (whole && !heavier && (whole.people >= SMALL || !taken)) return whole;
  for (let n = each.length - 1; n > 0; n--) {
    const name = each.slice(0, n).join(' ');
    const rest = each.slice(n).join(' ');
    const there = best(lines.filter((line) => line.key === name && isIn(line, rest)));
    if (there) return there;
  }
  return null;
}
