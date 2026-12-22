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
    otherwise: 'Usually opens in February. 2027 dates not posted yet',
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
  {
    name: 'Stronger Together',
    amount: 'Varies',
    about: 'From the Thomas E. Smith Foundation, for paralysis from spinal cord injury.',
    link: 'https://thomasesmithfoundation.org/grant-application/',
    windows: [],
    otherwise: 'Opens again in January. Exact date not posted yet',
  },
  {
    name: 'Bishstrong Foundation',
    amount: 'Up to $5,000',
    about: 'People in New England come first.',
    link: 'https://www.bishstrongfoundation.org/grants/',
    windows: [],
    otherwise: 'Apply from February to March 31',
  },
  {
    name: 'Ian Burkhart Foundation',
    amount: '$3,500 on average',
    about: 'For people with spinal cord injury.',
    link: 'https://www.ianburkhartfoundation.org/request-help',
    windows: [],
    otherwise: 'Next round in spring. Dates not posted yet',
  },
];

/** Those that take applications all year. */
export const GRANTS_ALL_YEAR: readonly { name: string; about: string; link: string }[] = [
  {
    name: 'Kelly Brush scholarships',
    about: 'Up to $500 for a camp, a clinic or trying equipment. For spinal cord injury.',
    link: 'https://kbf.org/scholarships/',
  },
  {
    name: 'Triumph Foundation',
    about: 'Up to $2,000. Southern California comes first.',
    link: 'https://triumph-foundation.org/outreach/grants-and-equipment/',
  },
  {
    name: 'Project 34',
    about: 'For spinal cord injury. Decided every quarter.',
    link: 'https://projectthirtyfour.com/grant-application/',
  },
  {
    name: 'Bryon Riesch Paralysis Foundation',
    about: 'For spinal cord injury. Decided every quarter, Wisconsin comes first.',
    link: 'https://brpf.org/charitable-grant-application/',
  },
  {
    name: 'Stacy Fuson Foundation',
    about: 'Sports and medical equipment.',
    link: 'https://stacyfusonfoundation.org/',
  },
];

export const GRANT_GUIDE =
  'https://wiki.ablebodied.org/books/grant-guide/page/grants-in-united-states';
