import {
  BowArrow,
  Dumbbell,
  FishingRod,
  Kayak,
  LandPlot,
  Mountain,
  Sailboat,
  Snowflake,
  Tent,
  Timer,
  TreePalm,
  Volleyball,
  Waves,
  WavesLadder,
} from 'lucide-react';
import type { ComponentType } from 'react';
import guides from './data/guide-index.json';
import { Handcycle, Horseshoe, Skis } from './icons';

/** The kinds of sport on the landing page. A place can offer several. */
export const SPORTS = [
  {
    id: 'cycling',
    name: 'Cycling',
    about: 'Handcycles, trikes, tandems, mountain biking',
    icon: Handcycle,
  },
  { id: 'paddling', name: 'Paddling', about: 'Kayaking, canoeing, rafting, rowing', icon: Kayak },
  {
    id: 'snow',
    name: 'Skiing and snowboarding',
    about: 'Sit-skis, cross-country, snowshoes',
    icon: Skis,
  },
  {
    id: 'trails',
    name: 'Hiking and camping',
    about: 'Trails, track chairs, campsites',
    icon: Tent,
  },
  {
    id: 'court',
    name: 'Team and court sports',
    about: 'Basketball, tennis, rugby, boccia',
    icon: Volleyball,
  },
  { id: 'climbing', name: 'Climbing', about: 'Rock, ice and indoor walls', icon: Mountain },
  {
    id: 'fitness',
    name: 'Fitness, yoga and dance',
    about: 'Yoga, weights, martial arts',
    icon: Dumbbell,
  },
  {
    id: 'shooting',
    name: 'Archery and shooting',
    about: 'Archery and target shooting',
    icon: BowArrow,
  },
  {
    id: 'surf',
    name: 'Surfing and water skiing',
    about: 'Surfing, water skiing, wakeboarding',
    icon: Waves,
  },
  {
    id: 'swimming',
    name: 'Swimming and diving',
    about: 'Pools, water aerobics, scuba',
    icon: WavesLadder,
  },
  { id: 'ice', name: 'Ice sports', about: 'Sled hockey, skating, curling', icon: Snowflake },
  {
    id: 'running',
    name: 'Track and racing',
    about: 'Racing wheelchairs, running, triathlon',
    icon: Timer,
  },
  { id: 'golf', name: 'Golf', about: 'Adaptive golf', icon: LandPlot },
  {
    id: 'fishing',
    name: 'Fishing',
    about: 'Piers, boats, adapted gear',
    icon: FishingRod,
  },
  {
    id: 'sailing',
    name: 'Sailing and boating',
    about: 'Sailing, boat trips, windsurfing',
    icon: Sailboat,
  },
  { id: 'horses', name: 'Horse riding', about: 'Riding and carriage driving', icon: Horseshoe },
  {
    id: 'beach',
    name: 'Beach access',
    about: 'Beach wheelchairs to borrow or rent',
    icon: TreePalm,
  },
] as const satisfies readonly {
  id: string;
  name: string;
  about: string;
  icon: ComponentType<{ className?: string }>;
}[];

export type SportId = (typeof SPORTS)[number]['id'];

/**
 * The sports the wiki shows. The first release is about handcycling only. Built with
 * VITE_WIKI_SPORTS=all, as at the test address, it shows every sport that has its guide.
 */
const OPEN: readonly string[] =
  import.meta.env.VITE_WIKI_SPORTS === 'all'
    ? ['cycling', ...Object.keys(guides.types)]
    : ['cycling'];
export const HANDCYCLING_ONLY = OPEN.length === 1;
export const isOpen = (sport: SportId): boolean => OPEN.includes(sport);

export const sportName = (id: SportId): string =>
  SPORTS.find((sport) => sport.id === id)?.name ?? '';

export const isSport = (value: string | null): value is SportId =>
  SPORTS.some((sport) => sport.id === value);
