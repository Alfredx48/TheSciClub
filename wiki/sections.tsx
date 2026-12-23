import { ArrowRight } from 'lucide-react';
import clubIcon from '../public/brand/sci-club-app-icon.svg?url';
import { CampLists } from './camp-cards';
import { campsFrom } from './camps';
import { Get1Help2, GrantCards } from './grant-cards';
import { comingUp, GRANT_COUNT } from './grants';
import { HEADING, LINK, PageLink } from './shell';
import type { SportId } from './sports';

const NEXT_CAMPS = 6;

/** The next camps with room, for one sport or for all, and the way to every one. */
export function Camps({ day, sport }: { day: string; sport: SportId | null }) {
  const coming = campsFrom(day, sport);
  if (coming.length === 0) return null;
  return (
    <section id="camps" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Multi-day camps</h2>
      <CampLists coming={coming.filter(({ full }) => !full).slice(0, NEXT_CAMPS)} before={[]} />
      <PageLink
        page={`camps=${sport ?? ''}`}
        className="mt-5 inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white"
      >
        {coming.length === 1 ? 'More about camps' : `See all ${coming.length} camps`}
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

/** The way to a first ride. */
export function Lessons() {
  return (
    <section className="mt-14 rounded-2xl border border-line bg-paper p-5 sm:mt-16 sm:p-6 lg:grid lg:grid-cols-[1fr_auto] lg:items-center lg:gap-10">
      <div>
        <h2 className="font-bold font-display text-[1.375rem] leading-snug">
          Never tried a handcycle?
        </h2>
        <p className="mt-1.5 max-w-[44rem] text-[1.0625rem]">
          Able Bodied gives free 1:1 lessons on electric assist handcycles in San Jose and
          Sebastopol, California, and answers questions by video call from anywhere.
        </p>
      </div>
      <a
        href="https://ablebodied.org/#lessons"
        className="mt-4 flex min-h-13 items-center justify-center gap-2 rounded-full bg-navy px-7 font-bold text-[1.0625rem] text-white lg:mt-0"
      >
        Book a free lesson
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </a>
    </section>
  );
}

/** The way to the grants. */
export function Paying() {
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Help paying for it</h2>
      <p className="mt-2 max-w-[42rem] text-[1.0625rem]">
        Grants can pay for part of your equipment, lessons or a camp, and Get1Help2 guides you
        through applying.{' '}
        <PageLink page="grants=" className={LINK}>
          See the grant guide
        </PageLink>
      </p>
    </section>
  );
}

/** The way into the club. */
export function Join() {
  return (
    <section
      aria-labelledby="join"
      className="mt-14 grid gap-6 rounded-3xl bg-navy p-6 text-white sm:mt-16 sm:p-9 lg:grid-cols-[1fr_auto] lg:items-center lg:gap-12"
    >
      <div>
        <p className="flex items-center gap-2.5 font-bold text-gold-hi">
          <img src={clubIcon} alt="" className="h-9 w-9 rounded-[0.5625rem]" />
          The SCI Club
        </p>
        <h2 id="join" className={`${HEADING} mt-3`}>
          Talk to people who have been there
        </h2>
        <p className="mt-2 max-w-[40rem] text-[1.0625rem]">
          The SCI Club is a private, invite-only club for people with spinal cord injury, their
          families and friends, and the staff who work with them. Members talk about places and
          equipment, and go to events together.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <a
          href="https://thesciclub.com/request-invite"
          className="flex min-h-13 items-center justify-center gap-2 rounded-full bg-gold px-7 font-bold text-[1.0625rem] text-on-gold hover:bg-gold-hi"
        >
          Ask for an invite
          <ArrowRight aria-hidden="true" className="h-5 w-5" />
        </a>
        <a
          href="https://thesciclub.com/events"
          className="flex min-h-13 items-center justify-center rounded-full border-2 border-white px-7 font-bold text-[1.0625rem] hover:bg-white/10"
        >
          See public events
        </a>
      </div>
    </section>
  );
}
