import { ArrowRight } from 'lucide-react';
import clubIcon from '../public/brand/sci-club-app-icon.svg?url';
import { ACTIVITIES, type ActivityId } from './activities';
import appStore from './badges/app-store.svg?url';
import googlePlay from './badges/google-play.png';
import { CampLists } from './camp-cards';
import { campsFrom } from './camps';
import { Get1Help2, GrantCards } from './grant-cards';
import { comingUp, forEquipment, GRANT_COUNT } from './grants';
import { HEADING, LINK, PageLink } from './shell';
import type { SportId } from './sports';

/** A heading that opens the page it names. */
const UNDERLINED = 'underline decoration-2 underline-offset-[0.2em] hover:decoration-4';
const NEXT_CAMPS = 6;
const NEXT_OF_SPORT = 4;

/** The next camps with room, for one sport or for all, and the way to every one. */
export function Camps({
  day,
  sport,
  activity,
}: {
  day: string;
  sport: SportId | null;
  /** Only camps that name this one of the sport's activities. */
  activity?: ActivityId;
}) {
  const said = ACTIVITIES.find(({ id }) => id === activity)?.said;
  // Hunting is not among the sports here, though it is on the list of camps.
  const coming = campsFrom(day, sport).filter(
    ({ name, about }) =>
      (!sport || !/hunt/i.test(name)) && (!said || said.test(`${name} ${about}`)),
  );
  if (coming.length === 0) return null;
  const next = coming.filter(({ full }) => !full).slice(0, sport ? NEXT_OF_SPORT : NEXT_CAMPS);
  const more = !activity && coming.length > next.length;
  return (
    <section id="camps" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>
        <PageLink page={`camps=${more ? (sport ?? '') : ''}`} className={UNDERLINED}>
          Multi-day camps
        </PageLink>
      </h2>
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
      <h2 className={HEADING}>
        <PageLink page="grants=" className={UNDERLINED}>
          Grant guide
        </PageLink>
      </h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        You can get grants for adaptive sports equipment such as a handcycle, and for lessons, camps
        and therapy. See who can apply, the deadlines, and which grants you can combine.
      </p>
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
      <h2 className={HEADING}>Grants to help pay</h2>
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
/**
 * The stores' own badges, unchanged. Google's file has its clear space around it, which the
 * margins take back so that both badges are 48 px high and line up.
 */
const APPS = [
  {
    name: 'Download on the App Store',
    link: 'https://apps.apple.com/app/id6825594961',
    badge: appStore,
    size: 'h-12',
  },
  {
    name: 'Get it on Google Play',
    link: 'https://play.google.com/store/apps/details?id=com.thesciclub.app',
    badge: googlePlay,
    size: '-m-[11.7px] h-[71.4px]',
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
          is an invite-only app for people with spinal cord injury, their families and friends, and
          the staff who work with them. Members talk about places and equipment, and go to events
          together.
        </p>
      </div>
      <div className="flex flex-wrap items-start gap-4 lg:flex-col">
        {APPS.map(({ name, link, badge, size }) => (
          <a key={name} href={link} className="block h-12">
            <img src={badge} alt={name} className={`${size} w-auto max-w-none`} />
          </a>
        ))}
      </div>
      <p className="text-[0.8125rem] text-white/80 lg:col-span-2">
        App Store is a trademark of Apple Inc. Google Play is a trademark of Google LLC.
      </p>
    </section>
  );
}
