import type { SportId } from './sports';

/** Multi-day camps. Dates and links are from each organizer's own page, checked on CAMPS_CHECKED. */
export const CAMPS_CHECKED = '2026-12-22';

export interface Camp {
  name: string;
  where: string;
  from: string;
  to: string;
  about: string;
  link: string;
  sports: readonly SportId[];
}

export const CAMPS: readonly Camp[] = [
  {
    name: 'CAF-Idaho Winter Sports Apex Weekend',
    where: 'Boise, Idaho',
    from: '2027-02-25',
    to: '2027-02-28',
    about: 'A day each of downhill skiing or snowboarding, sled hockey and Nordic skiing.',
    link: 'https://challengedathletes.org/idaho/',
    sports: ['snow', 'ice'],
  },
  {
    name: 'Turns & Berms',
    where: 'Bend, Oregon',
    from: '2027-04-22',
    to: '2027-04-26',
    about:
      'Skiing and adaptive mountain biking, with the Kelly Brush Foundation and Oregon Adaptive Sports.',
    link: 'https://kbf.org/camps/',
    sports: ['snow', 'cycling'],
  },
  {
    name: 'Kelly Brush Foundation Mountain Bike Camp',
    where: 'East Burke, Vermont',
    from: '2027-10-04',
    to: '2027-10-07',
    about: 'Adaptive mountain biking on the trails of northeast Vermont.',
    link: 'https://kbf.org/camps/',
    sports: ['cycling'],
  },
  {
    name: 'AMBC Fall Fest',
    where: 'Knoxville, Tennessee',
    from: '2027-11-05',
    to: '2027-11-06',
    about: 'A mountain bike festival that had handcycles to ride in 2026.',
    link: 'https://fallfest.ambcknox.org/',
    sports: ['cycling'],
  },
];

/** Held in 2026, with no 2027 dates on the organizer's page yet. All of them are for cycling. */
export const CAMPS_BEFORE: readonly { name: string; where: string; when: string; link: string }[] =
  [
    {
      name: 'CAF-Idaho Mountain Bike Basecamp',
      where: 'Boise, Idaho',
      when: 'April',
      link: 'https://challengedathletes.org/idaho/',
    },
    {
      name: 'CAF-Idaho Mountain Bike Apex Weekend',
      where: 'Boise, Idaho',
      when: 'May',
      link: 'https://challengedathletes.org/idaho/',
    },
    {
      name: 'Mammoth Adaptive Mountain Bike Camp',
      where: 'Mammoth Lakes, California',
      when: 'July',
      link: 'https://accessmammoth.org/event/adaptive-mountain-bike-camp-july-11-13/',
    },
    {
      name: 'Shepherd Center and Adaptive Sports Center camp',
      where: 'Crested Butte, Colorado',
      when: 'August',
      link: 'https://kbf.org/camps/',
    },
    {
      name: 'Learn to Ride Scholarship',
      where: 'Durango, Colorado',
      when: 'September',
      link: 'https://asadurango.com/specialty-programs/learn-to-ride-scholarship/',
    },
    {
      name: 'Oregon Mountain Biking with Craig Hospital',
      where: 'Bend, Oregon',
      when: 'September',
      link: 'https://craighospital.org/events/oregon-mountain-biking-2',
    },
  ];

export const CAMP_GUIDE =
  'https://wiki.ablebodied.org/books/2026/page/multi-day-handcycling-and-amtb-camps-2026';
