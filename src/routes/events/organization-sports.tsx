import { ArrowRight, Check, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { QuadFriendlyIcon } from '@/components/quad-friendly-icon';
import type {
  OrganizationPage,
  PageEquipment,
  PageFact,
  PageProgram,
  PageSport,
} from '@/lib/organization-page';
import {
  ORGANIZATION_CARD,
  ORGANIZATION_HEADING,
  ORGANIZATION_LINK,
} from '@/routes/events/organization-heading';
import { AddPhotos, PagePhotos } from '@/routes/events/organization-photos';
import { SportIcon, shortSportName } from '@/routes/events/organization-sport-icons';
import { EventDescription, safeHref } from '@/routes/events/rich-text';

const WORDS =
  'mt-3 text-[1.0625rem] text-ink leading-[1.5] [&_a]:font-bold [&_a]:text-emphasis [&_a]:underline [&_p+p]:mt-3';

export const hostOf = (link: string) =>
  link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');

/** To a page of the organization's own, outside the club. */
export function OutsideLink({
  link,
  className = ORGANIZATION_LINK,
  children,
}: {
  link: string | undefined;
  className?: string;
  children: ReactNode;
}) {
  const href = safeHref(link ?? null);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** "Fishing on ozasa.org". */
function More({ name, link }: { name: string; link: string | undefined }) {
  return (
    <OutsideLink
      link={link}
      className={`${ORGANIZATION_LINK} mt-3 inline-block py-2.5 [overflow-wrap:anywhere]`}
    >
      {name} on {hostOf(link ?? '')}
      <ArrowRight aria-hidden="true" className="ml-1.5 inline h-4.5 w-4.5" />
    </OutsideLink>
  );
}

/** When, where, what it costs: a name and what is known. */
export function PageFacts({ facts }: { facts: readonly PageFact[] }) {
  if (facts.length === 0) return null;
  return (
    <dl className="mt-4 grid gap-x-8 gap-y-3 text-ink first:mt-0 sm:grid-cols-2">
      {facts.map(({ name, value, link }) => (
        <div key={name}>
          <dt className="font-bold">{name}</dt>
          <dd className="mt-0.5 whitespace-pre-line">
            {safeHref(link ?? null) ? (
              <OutsideLink link={link} className="underline underline-offset-2">
                {value}
              </OutsideLink>
            ) : (
              value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Offers({ offers }: { offers: readonly string[] }) {
  if (offers.length === 0) return null;
  return (
    <ul className="mt-4 grid gap-x-8 gap-y-2 text-ink first:mt-0 sm:grid-cols-2">
      {offers.map((offer) => (
        <li key={offer} className="flex items-start gap-2.5">
          <Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emphasis" />
          {offer}
        </li>
      ))}
    </ul>
  );
}

/** What they have, a card each. */
export function EquipmentCards({ equipment }: { equipment: readonly PageEquipment[] }) {
  return (
    <>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {equipment.map(({ name, kind, eAssist, quad, picture, example, page }) => (
          <li
            key={`${name} ${kind ?? ''}`}
            className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-paper"
          >
            {picture ? (
              <div className="relative">
                {/* White whatever the theme: the makers' pictures are on white. */}
                <img
                  src={picture}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-40 w-full bg-white object-contain p-2"
                />
                <span className="absolute bottom-0 left-0 rounded-tr-lg bg-tint px-2.5 py-1 text-[0.875rem] text-ink2">
                  {example ? `Example: ${example}` : 'Stock photo'}
                </span>
              </div>
            ) : (
              <p className="grid h-40 place-items-center bg-tint text-ink2">No picture yet</p>
            )}
            <div className="border-line border-t p-4 text-ink [overflow-wrap:anywhere]">
              <h4 className="font-bold text-[1.0625rem] leading-snug">
                {page ? <OutsideLink link={page}>{name}</OutsideLink> : name}
              </h4>
              {kind ? <p className="mt-0.5 text-ink2">{kind}</p> : null}
              {eAssist || quad ? (
                <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                  {eAssist ? (
                    <li className="flex items-center gap-1.5">
                      <Zap aria-hidden="true" className="h-4.5 w-4.5" />
                      {eAssist === 'yes' ? 'E-assist' : 'E-assist option'}
                    </li>
                  ) : null}
                  {quad ? (
                    <li className="flex items-center gap-1.5">
                      <QuadFriendlyIcon className="h-4.5 w-4.5" />
                      Quad friendly
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {equipment.some(({ picture, example }) => picture && !example) ? (
        <p className="mt-3 text-ink2">Stock photos show the model.</p>
      ) : null}
    </>
  );
}

/** One of several things a sport is there, such as basketball and tennis. */
function Program({ program }: { program: PageProgram }) {
  const { name, about = '', facts = [], link, photos = [] } = program;
  return (
    <section className="mt-6 border-line border-t pt-5">
      <h4 className="font-bold text-[1.25rem] text-ink">{name}</h4>
      <EventDescription html="" text={about} className={WORDS} />
      <PageFacts facts={facts} />
      <PagePhotos photos={photos} most={2} />
      <More name={name} link={link} />
    </section>
  );
}

/** Its photos of a sport, but the one that leads the page. */
const photosOf = (page: OrganizationPage, id: string) =>
  (page.photos ?? []).slice(1).filter((photo) => photo.sport === id);
const equipmentOf = (page: OrganizationPage, id: string) =>
  (page.equipment ?? []).filter((item) => item.sport === id);

const partOf = (sport: string) => `org-sport-${sport}`;

const hasMore = (page: OrganizationPage, { id, name: _, ...rest }: PageSport) =>
  Object.keys(rest).length > 0 || photosOf(page, id).length > 0 || equipmentOf(page, id).length > 0;

/** One sport: what you do there, with pictures of it. */
function Sport({ sport, page }: { sport: PageSport; page: OrganizationPage }) {
  const { id, name, about = '', facts = [], programs = [], offers = [], link } = sport;
  const equipment = equipmentOf(page, id);
  const photos = photosOf(page, id);
  return (
    <section
      id={partOf(id)}
      tabIndex={-1}
      aria-labelledby={`${partOf(id)}-title`}
      className={`${ORGANIZATION_CARD} mt-4 scroll-mt-4 outline-none`}
    >
      <h3
        id={`${partOf(id)}-title`}
        className="flex items-center gap-3 font-bold font-display text-[1.5rem] text-ink leading-tight"
      >
        <SportIcon sport={id} className="h-7 w-7 shrink-0 text-emphasis" />
        {name}
      </h3>
      <EventDescription html="" text={about} className={WORDS} />
      <PageFacts facts={facts} />
      {programs.map((program) => (
        <Program key={program.name} program={program} />
      ))}
      {/* What follows is of the whole sport, not of its last program. */}
      {programs.length > 0 && (offers.length > 0 || equipment.length > 0 || photos.length > 0) ? (
        <hr className="mt-6 mb-5 border-line" />
      ) : null}
      <Offers offers={offers} />
      {equipment.length > 0 ? (
        <>
          <h4 className="mt-6 font-bold text-[1.125rem] text-ink">Handcycles they have</h4>
          <EquipmentCards equipment={equipment} />
        </>
      ) : null}
      <PagePhotos photos={photos} most={2} />
      {programs.length === 0 ? <More name={name} link={link} /> : null}
      <AddPhotos form={page.form} sport={id} />
    </section>
  );
}

const toldIn = (page: OrganizationPage) =>
  (page.sports ?? []).filter((sport) => hasMore(page, sport));

/** The sports at a glance, in the navy at the top: each goes to its part further down. */
export function SportBox({ page }: { page: OrganizationPage }) {
  const sports = page.sports ?? [];
  if (sports.length === 0) return null;
  const told = toldIn(page);
  return (
    <nav aria-label="Sports here" className="mt-5 rounded-2xl bg-white/10 px-4 py-2">
      <ul className="grid grid-cols-[auto_auto] gap-x-3 sm:grid-cols-3">
        {sports.map((sport) => {
          const inside = (
            <>
              <SportIcon sport={sport.id} className="h-5.5 w-7 shrink-0 text-gold-hi" />
              <span className="min-w-0 hyphens-auto break-words">{shortSportName(sport)}</span>
            </>
          );
          return (
            <li key={sport.id}>
              {told.includes(sport) ? (
                <button
                  type="button"
                  onClick={() => {
                    const part = document.getElementById(partOf(sport.id));
                    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                    part?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
                    part?.focus({ preventScroll: true });
                  }}
                  className="flex min-h-11 items-center gap-2 text-left font-bold underline-offset-4 hover:underline"
                >
                  {inside}
                </button>
              ) : (
                <span className="flex min-h-11 items-center gap-2 font-bold">{inside}</span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Each sport it offers, in a part of its own; those nothing more is known of are only named. */
export function OrganizationSports({ page }: { page: OrganizationPage }) {
  const told = toldIn(page);
  // With nothing more to tell of any, the box at the top has said it all.
  if (told.length === 0) return null;
  const named = (page.sports ?? []).filter((sport) => !told.includes(sport));
  return (
    <section aria-labelledby="org-sports-heading">
      <h2 id="org-sports-heading" className={ORGANIZATION_HEADING}>
        What you can do there
      </h2>
      {told.map((sport) => (
        <Sport key={sport.id} sport={sport} page={page} />
      ))}
      {named.length > 0 ? (
        <div className={`${ORGANIZATION_CARD} mt-4 text-ink`}>
          <p className="font-bold">Also offered</p>
          <p className="mt-1 mb-3 text-ink2">
            We don’t have the details yet.{' '}
            {page.form ? <OutsideLink link={page.form}>Add them</OutsideLink> : null}
          </p>
          <ul className="flex flex-wrap gap-2">
            {named.map(({ id, name }) => (
              <li
                key={id}
                className="flex min-h-11 items-center rounded-full bg-tint px-4 font-bold text-ink"
              >
                {name}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
