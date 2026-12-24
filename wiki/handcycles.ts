import data from './data/handcycles.json';
import atv from './pictures/bowhead-reach.webp';
import offRoad from './pictures/bowhead-rogue.webp';
import tadpole from './pictures/bowhead-rx.webp';
import prone from './pictures/reactive-adaptations-hammerhead.webp';
import trike from './pictures/reactive-adaptations-stinger.webp';
import attachable from './pictures/stricker-city-max.webp';
import recreational from './pictures/top-end-excelerator.webp';
import gravel from './pictures/top-end-force-3.webp';
import road from './pictures/top-end-force-rx.webp';

/** The types, the easiest to start on first. What is good and bad about each is from the first wiki. */
export const STYLES = [
  {
    id: 'delta-recreational',
    name: 'Recreational',
    about: 'Two wheels in the back and one in front, with a seat as high as a wheelchair’s.',
    good: 'Easy to get on and off, simpler, costs less',
    mind: 'Can tip in turns, not meant for long rides',
    pros: ['Easy to get on and off', 'Usually simpler', 'Costs less'],
    cons: ['Not made for long, hard rides', 'Can tip if you turn too fast'],
    picture: recreational,
    shows: 'Top End Excelerator',
  },
  {
    id: 'delta-gravel',
    name: 'Gravel',
    about: 'Low and stable, with mountain bike tires and no suspension.',
    good: 'Comfortable, for roads and gravel',
    mind: 'Wide turns, front wheel can spin on steep gravel',
    pros: [
      'Low, so it is stable in turns',
      'More room to swing a leg over the crank',
      'A simpler drivetrain, with less to go wrong',
      'More comfortable than two wheels in front',
    ],
    cons: [
      'Needs a lot of room to turn',
      'Less clearance than an off-road handcycle',
      'The front wheel can spin going uphill on gravel',
    ],
    picture: gravel,
    shows: 'Top End Force 3',
  },
  {
    id: 'delta-road',
    name: 'Road',
    about:
      'Very low and built to be light. On most you lie almost flat. On a few you kneel, which takes good trunk control.',
    good: 'Fast, stable in turns',
    mind: 'Hard for drivers to see, almost no clearance',
    pros: [
      'Low, so it is stable in turns',
      'Little wind resistance, so you go faster',
      'Usually lighter, which helps getting it into a car',
    ],
    cons: [
      'Hard for drivers to see',
      'Getting in and out is hard',
      'Almost no clearance',
      'The front wheel can spin going uphill on gravel',
    ],
    picture: road,
    shows: 'Top End Force RX',
  },
  {
    id: 'delta-off-road',
    name: 'Off-road, one wheel in front',
    about: 'Like the gravel type, with suspension for rougher ground.',
    good: 'Smooth ride, even over potholes',
    mind: 'Wide turns, front wheel can spin on climbs',
    pros: ['Goes off-road', 'Suspension smooths the ride, also over potholes'],
    cons: [
      'The front wheel drives it, so it can lose grip on climbs',
      'Needs too much room to turn for many trails',
    ],
    picture: offRoad,
    shows: 'Bowhead Rogue',
  },
  {
    id: 'tadpole',
    name: 'Off-road, two wheels in front',
    about: 'Also called a tadpole. The back wheel drives it.',
    good: 'Tight turns, grips well on climbs',
    mind: 'Sits high, so it can tip',
    pros: [
      'Turns tightly',
      'The back wheel drives it, for better grip going uphill',
      'A high seat is easier to transfer to, though lifting a leg over the crank can be hard',
    ],
    cons: ['Sits high, so it can tip', 'A fairly complicated drivetrain'],
    picture: tadpole,
    shows: 'Bowhead RX',
  },
  {
    id: 'prone',
    name: 'Prone',
    about: 'You kneel, facing forward and down, and hold a handlebar.',
    good: 'Steep descents and rocks',
    mind: 'Harder to get into, to crank and to steer',
    pros: [
      'Good for going downhill, with a handlebar like a regular bike',
      'You can balance off rocks with your arms',
    ],
    cons: ['Harder to transfer to', 'Harder to crank and steer', 'Less comfortable'],
    picture: prone,
    shows: 'Reactive Adaptations Hammerhead',
  },
  {
    id: 'attachable',
    name: 'Attachable',
    about: 'A third wheel with a hand crank that clamps onto your wheelchair.',
    good: 'No transfer, and your wheelchair comes along',
    mind: 'Poor grip uphill, tips more easily',
    pros: ['No transfer', 'Easier to store', 'Your wheelchair comes with you'],
    cons: ['Usually poor grip going uphill', 'Your wheelchair tips more easily'],
    picture: attachable,
    shows: 'Stricker City Max',
  },
  {
    id: 'a-atv',
    name: 'Adaptive ATV',
    about:
      'Three or four wheels and no crank, for trails that most handcycles cannot ride. Most have a motor.',
    good: 'Reaches places you thought were out of reach',
    mind: 'Less of a workout',
    pros: ['Gets you to places you never thought you could go'],
    cons: ['Less of a workout', 'Less of a challenge'],
    picture: atv,
    shows: 'Bowhead Reach',
  },
  {
    id: 'recumbent-trike',
    name: 'Recumbent trike, pedaled by foot',
    about: 'Not a handcycle: pedaled with your feet, sitting back between three wheels.',
    good: 'Easier to balance than a bike',
    mind: 'You need strength in your legs',
    pros: ['Three wheels, so it is easier to balance'],
    cons: ['Heavier than a two-wheel bike', 'You need strength in your legs'],
    picture: trike,
    shows: 'Reactive Adaptations Stinger',
  },
] as const satisfies readonly {
  id: string;
  name: string;
  about: string;
  /** The pros and the cons, in a few words. */
  good: string;
  mind: string;
  pros: readonly string[];
  cons: readonly string[];
  picture: string;
  /** What the picture shows. */
  shows: string;
}[];

export type Style = (typeof STYLES)[number];
export type StyleId = Style['id'];

export const isStyle = (value: string): value is StyleId => STYLES.some(({ id }) => id === value);
export const styleOf = (id: StyleId): Style => STYLES.find((style) => style.id === id) ?? STYLES[0];

/** Somebody who sells it, and for how much. */
export interface Dealer {
  seller: string;
  /** Which one, where the same shop sells several. */
  product?: string;
  usd?: number;
  url: string;
  checked?: string;
}

/** One model. What is missing is not known, and nothing is said about it. */
export interface Handcycle {
  slug: string;
  name: string;
  /** Its maker's page. */
  maker: string;
  style: StyleId;
  about: string;
  /** As it is asked, in the currency it is asked in. */
  price?: string;
  /** In US dollars, where that is how it is sold new. */
  usd?: number;
  /** When the price was looked up. */
  checked?: string;
  /** `motor` only moves with its motor, `gravity` only rolls downhill: neither has cranks. */
  eAssist?: 'yes' | 'option' | 'no' | 'motor' | 'gravity';
  /** Can be ordered with controls or grips for quadriplegics. */
  quad?: boolean;
  suspension?: boolean;
  picture?: string;
  /** More of it, our own copies. */
  photos?: readonly { src: string; from?: string; page?: string }[];
  /** What to know before asking for it: that it is gone, or could not be confirmed. */
  note?: string;
  /** Its maker's or seller's page. */
  link?: string;
  specs?: Readonly<Record<string, string>>;
  /** Its maker has stopped making it. */
  gone?: boolean;
  /** The pages the figures were read on. */
  sources?: readonly string[];
  /** The maker's spec sheets, manuals and brochures. */
  documents?: readonly { title: string; url: string; kind?: string }[];
  /** What sellers in the United States ask, the cheapest first. */
  dealers?: readonly Dealer[];
  videos?: readonly { title: string; by?: string; url: string; about?: string; poster?: string }[];
}

export const HANDCYCLES: readonly Handcycle[] = (data as unknown as Handcycle[]).toSorted((a, b) =>
  a.name.localeCompare(b.name, 'en'),
);

export const handcycleOf = (slug: string): Handcycle | undefined =>
  HANDCYCLES.find((one) => one.slug === slug);

export const ofStyle = (style: StyleId): Handcycle[] =>
  HANDCYCLES.filter((one) => one.style === style);

export const inDollars = (usd: number) => `$${usd.toLocaleString('en-US')}`;

/** "$1,449 to $5,999": from the cheapest to the dearest whose price in US dollars is known. */
export function priceRange(cycles: readonly Handcycle[]): string | undefined {
  const known = cycles.flatMap(({ usd }) => usd ?? []);
  if (known.length === 0) return undefined;
  const [least, most] = [Math.min(...known), Math.max(...known)];
  return least === most ? inDollars(least) : `${inDollars(least)} to ${inDollars(most)}`;
}
