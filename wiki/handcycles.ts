import { OLD_WIKI } from './old-wiki';
import atv from './pictures/bowhead-reach.webp';
import offRoad from './pictures/bowhead-rogue.webp';
import tadpole from './pictures/bowhead-rx.webp';
import prone from './pictures/reactive-adaptations-hammerhead.webp';
import trike from './pictures/reactive-adaptations-stinger.webp';
import attachable from './pictures/stricker-city-max.webp';
import recreational from './pictures/top-end-excelerator.webp';
import gravel from './pictures/top-end-force-3.webp';
import road from './pictures/top-end-force-g.webp';

/** Until each has a page here, today's wiki lists the models of a style, with prices. */
const STYLES_BOOK = `${OLD_WIKI}/books/handcycle-styles/page/`;

export interface CycleStyle {
  name: string;
  about: string;
  /** From the wiki's own lists of pros and cons. */
  good: string;
  mind: string;
  picture: string;
  /** What the picture shows. */
  model: string;
  link: string;
  models: number;
  /** Those with a motor that helps, fitted or as an option. Not said for what has no crank. */
  eAssist?: number;
  /** Those that can be ordered with controls or grips for quadriplegics. */
  quad: number;
}

/** The styles on the wiki, the easiest to start on first. Counted on December 22, 2026. */
export const CYCLE_STYLES: readonly CycleStyle[] = [
  {
    name: 'Recreational',
    about: 'Two wheels in the back and one in front, with a seat as high as a wheelchair’s.',
    good: 'Easy to get on and off, simpler, costs less',
    mind: 'Can tip in turns, not meant for long rides',
    picture: recreational,
    model: 'Top End Excelerator',
    link: `${STYLES_BOOK}delta-recreational`,
    models: 14,
    eAssist: 4,
    quad: 3,
  },
  {
    name: 'Gravel',
    about: 'Low and stable, with mountain bike tires and no suspension.',
    good: 'Comfortable, for roads and gravel',
    mind: 'Wide turns, front wheel can spin on steep gravel',
    picture: gravel,
    model: 'Top End Force 3',
    link: `${STYLES_BOOK}delta-gravel`,
    models: 16,
    eAssist: 11,
    quad: 12,
  },
  {
    name: 'Road',
    about: 'Very low: you lie almost flat. Built to be light.',
    good: 'Fast, stable in turns',
    mind: 'Hard for drivers to see, almost no clearance',
    picture: road,
    model: 'Top End Force G',
    link: `${STYLES_BOOK}delta-road`,
    models: 21,
    eAssist: 3,
    quad: 13,
  },
  {
    name: 'Off-road, one wheel in front',
    about: 'Like the gravel style, with suspension for rougher ground.',
    good: 'Smooth ride, even over potholes',
    mind: 'Wide turns, front wheel can spin on climbs',
    picture: offRoad,
    model: 'Bowhead Rogue',
    link: `${STYLES_BOOK}delta-off-road`,
    models: 10,
    eAssist: 9,
    quad: 8,
  },
  {
    name: 'Off-road, two wheels in front',
    about: 'Also called a tadpole. The back wheel drives it.',
    good: 'Tight turns, grips well on climbs',
    mind: 'Sits high, so it can tip',
    picture: tadpole,
    model: 'Bowhead RX',
    link: `${STYLES_BOOK}tadpole`,
    models: 13,
    eAssist: 11,
    quad: 9,
  },
  {
    name: 'Prone',
    about: 'You kneel, facing forward and down, and hold a handlebar.',
    good: 'Steep descents and rocks',
    mind: 'Harder to get into, to crank and to steer',
    picture: prone,
    model: 'Reactive Adaptations Hammerhead',
    link: `${STYLES_BOOK}prone`,
    models: 6,
    eAssist: 6,
    quad: 0,
  },
  {
    name: 'Attachable',
    about: 'A third wheel with a hand crank that clamps onto your wheelchair.',
    good: 'No transfer, and your wheelchair comes along',
    mind: 'Poor grip uphill, tips more easily',
    picture: attachable,
    model: 'Stricker City Max',
    link: `${STYLES_BOOK}attachable`,
    models: 22,
    eAssist: 16,
    quad: 18,
  },
  {
    name: 'Adaptive ATV',
    about: 'Four wheels and no crank, for trails that most handcycles cannot ride.',
    good: 'Reaches places you thought were out of reach',
    mind: 'Less of a workout',
    picture: atv,
    model: 'Bowhead Reach',
    link: `${STYLES_BOOK}a-atv`,
    models: 10,
    quad: 7,
  },
  {
    name: 'Recumbent trike',
    about: 'Pedaled with your feet, sitting back between three wheels.',
    good: 'Easier to balance than a bike',
    mind: 'You need strength in your legs',
    picture: trike,
    model: 'Reactive Adaptations Stinger',
    link: `${STYLES_BOOK}recumbent-trike-ezN`,
    models: 1,
    eAssist: 1,
    quad: 0,
  },
];
