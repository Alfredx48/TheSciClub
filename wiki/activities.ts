/**
 * What a sport of the map is made of: "Team and court sports" are tennis, basketball and more, and
 * who looks for tennis wants only the clubs that have it. The map's data has only the sport, so
 * this is read from what the organizations' pages say (`saidIn`).
 */
interface Activity {
  id: string;
  /** Its SportId: sports.ts itself is not for the build's settings, which read this file too. */
  sport: string;
  /** As it is named inside a sentence. */
  name: string;
  /** What people type for it, in the singular, besides its name. */
  words?: readonly string[];
  /** How the pages say it, in English and in the names of clubs. */
  said: RegExp;
  /** What those have who offer the sport and name none of its activities. */
  usual?: true;
}

export const ACTIVITIES = [
  {
    id: 'table-tennis',
    sport: 'court',
    name: 'table tennis',
    words: ['ping pong', 'pingpong'],
    said: /table[- ]tennis|ping[- ]?pong|tischtennis|tennis de table/i,
  },
  {
    id: 'tennis',
    sport: 'court',
    name: 'tennis',
    said: /(?<!table[- ]|tisch|tafel)tennis(?! de table)/i,
  },
  {
    id: 'basketball',
    sport: 'court',
    name: 'basketball',
    said: /basket/i,
  },
  { id: 'pickleball', sport: 'court', name: 'pickleball', said: /pickleball/i },
  { id: 'rugby', sport: 'court', name: 'rugby', words: ['quad rugby'], said: /rugby/i },
  { id: 'boccia', sport: 'court', name: 'boccia', words: ['bocce'], said: /bocc(?:ia|e)/i },
  {
    id: 'power-soccer',
    sport: 'court',
    name: 'power soccer',
    words: ['powerchair football', 'power chair football', 'powerchair soccer', 'power football'],
    said: /power(?:ed)?[- ]?(?:chair|wheelchair)?[- ](?:soccer|football)|foot[- ]?fauteuil/i,
  },
  {
    id: 'wheelchair-football',
    sport: 'court',
    name: 'wheelchair football',
    // Not Britain's association of that name, which is for power soccer.
    said: /wheelchair football(?! association)|USAWFL/i,
  },
  {
    id: 'soccer',
    sport: 'court',
    name: 'soccer and football',
    words: ['soccer', 'football'],
    said: /soccer|football|futsal|foot[- ]?fauteuil/i,
  },
  {
    id: 'volleyball',
    sport: 'court',
    name: 'volleyball',
    words: ['sitting volleyball'],
    said: /volley/i,
  },
  {
    id: 'softball',
    sport: 'court',
    name: 'softball',
    said: /softball/i,
  },
  {
    id: 'baseball',
    sport: 'court',
    name: 'baseball',
    words: ['beep baseball'],
    said: /baseball|miracle league/i,
  },
  {
    id: 'badminton',
    sport: 'court',
    name: 'badminton',
    words: ['para badminton'],
    said: /badminton/i,
  },
  { id: 'fencing', sport: 'court', name: 'fencing', said: /fencing|fencer|escrime/i },
  { id: 'handball', sport: 'court', name: 'handball', said: /handball/i },
  {
    id: 'power-hockey',
    sport: 'court',
    name: 'power hockey',
    words: ['powerchair hockey', 'floorball', 'wheelchair floorball'],
    said: /(?:wheelchair|power(?:chair)?|electric)[- ]hockey|(?:rollstuhl|rolstoel|e-)hockey|floorball/i,
  },
  { id: 'goalball', sport: 'court', name: 'goalball', said: /goalball/i },
  { id: 'bowling', sport: 'court', name: 'bowling', said: /bowling/i },
  { id: 'lacrosse', sport: 'court', name: 'lacrosse', said: /lacrosse/i },
  {
    id: 'kayaking',
    sport: 'paddling',
    name: 'kayaking',
    words: ['kayak'],
    said: /kayak/i,
  },
  { id: 'canoeing', sport: 'paddling', name: 'canoeing', words: ['canoe'], said: /cano(?:e|ing)/i },
  {
    id: 'paddleboarding',
    sport: 'paddling',
    name: 'paddleboarding',
    words: ['paddleboard', 'paddle boarding', 'paddle board', 'stand up paddling'],
    said: /paddle[- ]?board|stand[- ]?up[- ]paddl|\bSUP\b/i,
  },
  { id: 'rafting', sport: 'paddling', name: 'rafting', words: ['raft'], said: /\braft/i },
  {
    id: 'rowing',
    sport: 'paddling',
    name: 'rowing',
    words: ['row'],
    said: /\brow(?:ing|ers?)\b|aviron/i,
  },
  {
    id: 'sled-hockey',
    sport: 'ice',
    name: 'sled hockey',
    words: ['sledge hockey', 'para hockey', 'para ice hockey', 'ice hockey', 'hockey'],
    said: /hockey/i,
  },
  {
    id: 'curling',
    sport: 'ice',
    name: 'curling',
    words: ['wheelchair curling'],
    said: /curling/i,
  },
  { id: 'skating', sport: 'ice', name: 'ice skating', words: ['skating'], said: /skat(?:ing|e)/i },
  { id: 'yoga', sport: 'fitness', name: 'yoga', said: /yoga/i },
  {
    id: 'dance',
    sport: 'fitness',
    name: 'dance',
    words: ['dancing', 'wheelchair dance', 'wheelchair dancing'],
    said: /danc(?:e|ing)/i,
  },
  {
    id: 'archery',
    sport: 'shooting',
    name: 'archery',
    words: ['bow and arrow', 'para archery'],
    said: /archer|\bbows?\b|tir à l['’]arc/i,
    usual: true,
  },
  {
    id: 'target-shooting',
    sport: 'shooting',
    name: 'shooting',
    words: ['target shooting', 'air rifle', 'rifle', 'trap shooting', 'trapshooting', 'gun'],
    // Not an archery shoot, and not Germany's shooting clubs that are there for their archery.
    said: /(?<!archery |3D )shoot|rifle|pistol|\bguns?\b|\bclays?\b|trapshoot|tir sportif/i,
  },
  {
    id: 'blowgun',
    sport: 'shooting',
    name: 'blowgun',
    words: ['blow gun', 'sarbacane'],
    said: /blow ?gun|sarbacane/i,
  },
  {
    id: 'fishing',
    sport: 'fishing',
    name: 'fishing',
    words: ['fish', 'angling'],
    said: /fish|angling/i,
    usual: true,
  },
  {
    id: 'hunting',
    sport: 'fishing',
    name: 'hunting',
    words: ['hunt', 'deer hunting', 'turkey hunting'],
    said: /\bhunt(?:s|ing|ers)?\b/i,
  },
  {
    id: 'boxing',
    sport: 'fitness',
    name: 'boxing',
    words: ['wheelchair boxing'],
    said: /\b(?:kick)?box(?:ing|ers?|e)\b/i,
  },
  {
    id: 'martial-arts',
    sport: 'fitness',
    name: 'martial arts',
    words: ['martial art', 'karate', 'judo', 'taekwondo', 'jiu jitsu'],
    said: /martial art|karate|judo|taekwondo|jiu[- ]?jitsu|aikido/i,
  },
  {
    id: 'scuba',
    sport: 'swimming',
    name: 'scuba diving',
    words: ['scuba', 'diving'],
    said: /scuba|\bdiv(?:ing|ers?|es?)\b/i,
  },
  {
    id: 'swimming',
    sport: 'swimming',
    name: 'swimming',
    words: ['swim'],
    said: /\bsw[ia]m|natation|aquatic|schwimm|zwem|nuoto/i,
    usual: true,
  },
  { id: 'surfing', sport: 'surf', name: 'surfing', words: ['surfing'], said: /\bsurf(?!ac)/i },
  {
    id: 'water-skiing',
    sport: 'surf',
    name: 'water skiing',
    words: ['water ski', 'waterskiing', 'waterski'],
    said: /water[- ]?ski/i,
  },
  {
    id: 'wakeboarding',
    sport: 'surf',
    name: 'wakeboarding',
    words: ['wakeboard'],
    said: /wakeboard/i,
  },
  {
    id: 'cross-country',
    sport: 'snow',
    name: 'cross-country skiing',
    words: ['cross country', 'cross country ski', 'nordic skiing', 'nordic ski'],
    said: /cross[- ]?country|\bnordic|langlauf|ski de fond/i,
  },
  {
    id: 'snowboarding',
    sport: 'snow',
    name: 'snowboarding',
    words: ['snowboard'],
    said: /snowboard/i,
  },
] as const satisfies readonly Activity[];

export type ActivityId = (typeof ACTIVITIES)[number]['id'];

/** The ids of the places that have each activity. */
export type Said = Readonly<Partial<Record<ActivityId, readonly string[]>>>;

interface Listed {
  id: string;
  name: string;
  unsure?: readonly string[];
  places: readonly {
    id: string;
    name?: string;
    sports: readonly string[];
    programs?: readonly { name: string }[];
  }[];
}
interface Page {
  about?: readonly string[];
  sports?: Readonly<Record<string, unknown>>;
}

/** Every text in it but addresses, and where photos came from. */
export function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, one]) =>
    key === 'link' || key === 'photos' ? [] : textsIn(one),
  );
}

/**
 * Who has which activity, by what is said of that sport there. Where only some places of an
 * organization name it, it is only at those.
 */
export function saidIn(
  organizations: readonly Listed[],
  pages: Readonly<Record<string, Page | undefined>>,
): Said {
  const found: Partial<Record<string, string[]>> = {};
  for (const { id, name, unsure = [], places } of organizations) {
    const page = pages[id];
    const sports = new Set(places.flatMap((place) => place.sports));
    for (const sport of sports) {
      if (unsure.includes(sport)) continue;
      const there = places.filter((place) => place.sports.includes(sport));
      const text = [name, ...(page?.about ?? []), ...textsIn(page?.sports?.[sport])].join('\n');
      const its: readonly Activity[] = ACTIVITIES.filter((one) => one.sport === sport);
      const at = its.map(({ said }) => {
        const named = there.filter(({ name: own = '', programs = [] }) =>
          [own, ...programs.map((one) => one.name)].some((one) => said.test(one)),
        );
        return named.length > 0 ? named : said.test(text) ? there : [];
      });
      const none = at.every((places) => places.length === 0);
      its.forEach(({ id: activity, usual }, n) => {
        const here = none && usual ? there : (at[n] ?? []);
        if (here.length === 0) return;
        const ids = found[activity] ?? [];
        found[activity] = ids;
        ids.push(...here.map((place) => place.id));
      });
    }
  }
  return found;
}
