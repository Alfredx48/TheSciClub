import type { Window } from './dates';

/** Grants for adaptive sports. Dates are from each funder's own page, checked on GRANTS_CHECKED. */
export const GRANTS_CHECKED = '2026-12-22';

export interface Grant {
  name: string;
  amount: string;
  about: string;
  link: string;
  /** When applications are taken, where the funder gives days. */
  windows: readonly Window[];
  /** Said when no window is left, or none was given. */
  otherwise: string;
}

export const GRANTS: readonly Grant[] = [
  {
    name: 'High Fives Foundation',
    amount: 'About $3,000 to $5,000',
    about: 'For people hurt in outdoor sports or other life-changing accidents.',
    link: 'https://highfivesfoundation.org/grant-application/',
    windows: [
      { opens: '2027-01-01', closes: '2027-01-30' },
      { opens: '2027-07-01', closes: '2027-07-31' },
    ],
    otherwise: 'Takes applications every January and July',
  },
  {
    name: 'Victoria’s Victory Foundation',
    amount: '$1,500 to $3,000 on average',
    about: 'Scholarships for people with mobility disabilities.',
    link: 'https://victoriasvictory.org/scholarships',
    windows: [
      { opens: '2027-01-04', closes: '2027-01-29' },
      { opens: '2027-05-10', closes: '2027-06-18' },
      { opens: '2027-09-20', closes: '2027-10-15' },
    ],
    otherwise: 'Three times a year',
  },
  {
    name: 'Kelly Brush Foundation',
    amount: '$1,500 to $5,000',
    about: 'Sports equipment for people with paralysis: handcycles, monoskis, sport chairs.',
    link: 'https://kellybrushfoundation.org/theactivefund/',
    windows: [],
    otherwise: 'Closed now. Next dates not announced yet',
  },
  {
    name: 'GoHawkeye',
    amount: 'Rarely over $5,000',
    about: 'Adaptive sports equipment and experiences, in the United States.',
    link: 'https://gohawkeye.org/grants/',
    windows: [],
    otherwise: 'Apply by April 30 or October 31 each year',
  },
  {
    name: 'Team Catapult',
    amount: 'Varies',
    about: 'Competition fees, travel, coaching and equipment for athletes.',
    link: 'https://teamcatapult.org/grants',
    windows: [],
    otherwise: 'Opens in spring 2027',
  },
  {
    name: 'Challenged Athletes Foundation',
    amount: 'About $3,000, sometimes more',
    about: 'One of the largest adaptive sports grant programs, open worldwide.',
    link: 'https://www.challengedathletes.org/grants/adaptive-sports-equipment-grants/',
    windows: [],
    otherwise: 'Opens again in fall 2027',
  },
];

export const GRANT_GUIDE =
  'https://wiki.ablebodied.org/books/grant-guide/page/grants-in-united-states';
