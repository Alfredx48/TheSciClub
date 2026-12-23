import { ArrowRight, Smartphone } from 'lucide-react';
import clubIcon from '../public/brand/sci-club-app-icon.svg?url';
import { CampLists } from './camp-cards';
import { campsFrom } from './camps';
import { Get1Help2, GrantCards } from './grant-cards';
import { comingUp, forEquipment, GRANT_COUNT } from './grants';
import { HEADING, LINK, PageLink } from './shell';
import type { SportId } from './sports';

const NEXT_CAMPS = 6;
const NEXT_OF_SPORT = 4;

/** The next camps with room, for one sport or for all, and the way to every one. */
export function Camps({ day, sport }: { day: string; sport: SportId | null }) {
  // Hunting is not among the sports here, though it is on the list of camps.
  const coming = campsFrom(day, sport).filter(({ name }) => !sport || !/hunt/i.test(name));
  if (coming.length === 0) return null;
  const next = coming.filter(({ full }) => !full).slice(0, sport ? NEXT_OF_SPORT : NEXT_CAMPS);
  const more = coming.length > next.length;
  return (
    <section id="camps" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Multi-day camps</h2>
      <CampLists coming={next} before={[]} />
      <PageLink
        page={`camps=${more ? (sport ?? '') : ''}`}
        className="mt-5 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
      >
        {more ? `See all ${coming.length} camps` : 'See every camp'}
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </PageLink>
    </section>
  );
}

/** The next grants, and the way to all of them. */
export function Grants({ day }: { day: string }) {
  return (
    <section id="grants" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Grant guide</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        Help paying for equipment, lessons, camps and therapy. These come up next.
      </p>
      <Get1Help2 />
      <GrantCards grants={comingUp(day, 6)} />
      <PageLink
        page="grants="
        className="mt-5 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
      >
        See all {GRANT_COUNT} grants
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </PageLink>
    </section>
  );
}

/** The way to the grants. With a day, for a sport other than handcycling, which Get1Help2 is for. */
export function Paying({ day }: { day?: string }) {
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Help paying for it</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        Grants can pay for part of your equipment, lessons or a camp.
      </p>
      {day ? <GrantCards grants={forEquipment(day)} /> : <Get1Help2 />}
      <PageLink
        page={day ? 'grants=sport' : 'grants='}
        className={`${LINK} mt-3 inline-flex min-h-11 items-center`}
      >
        {day ? 'See every grant for sports equipment' : `See all ${GRANT_COUNT} grants`}
      </PageLink>
    </section>
  );
}

/** The way into the club. */
const CLUB = 'https://thesciclub.com/';
const APPS = [
  { name: 'App Store', link: 'https://apps.apple.com/app/id6825594961' },
  {
    name: 'Google Play',
    link: 'https://play.google.com/store/apps/details?id=com.thesciclub.app',
  },
];

export function Join() {
  return (
    <section
      aria-labelledby="join"
      className="mt-14 grid gap-6 rounded-3xl bg-navy p-6 text-white sm:mt-16 sm:p-9 lg:grid-cols-[1fr_auto] lg:items-center lg:gap-12"
    >
      <div>
        <p className="flex items-center gap-2.5 font-bold text-gold-hi">
          <img src={clubIcon} alt="" className="h-9 w-9 rounded-[0.5625rem]" />
          <a href={CLUB} className="underline underline-offset-4">
            The SCI Club
          </a>
        </p>
        <h2 id="join" className={`${HEADING} mt-3`}>
          Talk to people who have been there
        </h2>
        <p className="mt-2 max-w-[40rem] text-[1.0625rem]">
          <a href={CLUB} className="font-bold underline underline-offset-4">
            The SCI Club
          </a>{' '}
          is a private, invite-only club for people with spinal cord injury, their families and
          friends, and the staff who work with them. Members talk about places and equipment, and go
          to events together. Anybody can register for its public events, with no invite.
        </p>
      </div>
      <p className="flex flex-wrap gap-x-8 lg:flex-col">
        {APPS.map(({ name, link }) => (
          <a
            key={name}
            href={link}
            className="inline-flex min-h-11 items-center gap-2 font-bold text-[1.0625rem] text-gold-hi underline underline-offset-4"
          >
            <Smartphone aria-hidden="true" className="h-5 w-5" />
            {name}
          </a>
        ))}
      </p>
    </section>
  );
}
