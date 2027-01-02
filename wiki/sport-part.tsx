import { ArrowRight, Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { hostOf } from './contact-card';
import { timeWords } from './dates';
import { Fact } from './facts';
import type { SportDetails, SportFact, SportProgram } from './organization-pages';
import { AddPhotos, type Photo, Photos } from './photos';
import { isWebAddress, RichText } from './rich-text';
import type { Sent, SentPhoto } from './sent';
import { LINK, PageLink } from './shell';
import { SPORTS, type SportId } from './sports';

export function Checks({ offers }: { offers: readonly string[] }) {
  if (offers.length === 0) return null;
  return (
    <ul className="mt-4 grid gap-x-8 gap-y-2 first:mt-0 sm:grid-cols-2">
      {offers.map((offer) => (
        <li key={offer} className="flex items-start gap-2.5">
          <Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emphasis" />
          {offer}
        </li>
      ))}
    </ul>
  );
}

function Facts({ facts }: { facts: readonly SportFact[] }) {
  if (facts.length === 0) return null;
  return (
    <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
      {facts.map(({ name, value, link }) => (
        <Fact key={name} name={name}>
          {link ? (
            <a href={link} className="underline underline-offset-2">
              {value}
            </a>
          ) : (
            timeWords(value)
          )}
        </Fact>
      ))}
    </dl>
  );
}

const MORE = `${LINK} mt-3 inline-flex min-h-11 items-center gap-1.5`;

/** One of several things a sport is there, such as basketball and tennis. */
function Program({ program, besides }: { program: SportProgram; besides: string | undefined }) {
  const { name, about = [], facts = [], link, photos = [] } = program;
  const shown = photos.filter(({ src }) => src !== besides);
  return (
    <section className="mt-6 border-line border-t pt-5">
      <h4 className="font-bold text-[1.25rem]">{name}</h4>
      {about.map((words) => (
        <p key={words} className="mt-2 max-w-[44rem]">
          {words}
        </p>
      ))}
      <Facts facts={facts} />
      {shown.length > 0 && <Photos photos={shown} most={2} />}
      {link && (
        <a href={link} aria-label={`${name}, on their website`} className={MORE}>
          {name} on {hostOf(link)}
          <ArrowRight aria-hidden="true" className="h-4.5 w-4.5" />
        </a>
      )}
    </section>
  );
}

interface SportPartProps {
  sport: SportId;
  details: SportDetails | undefined;
  /** What somebody sent through the form. */
  sent: NonNullable<Sent['bySport']>[SportId] | undefined;
  /** Those its notes can have in them. */
  sentPhotos: readonly SentPhoto[];
  photos: readonly Photo[];
  /** The photo at the top of the page, which is not shown again. */
  besides?: string | undefined;
  /** The form's address, for photos of this sport there. */
  add: string;
  /** What only this sport has, such as its handcycles. */
  children?: ReactNode;
}

/** One sport at one organization: what you do there, with pictures of it. */
export function SportPart({
  sport,
  details,
  sent,
  sentPhotos,
  photos,
  besides,
  add,
  children,
}: SportPartProps) {
  const { name: usual, icon: Icon } = SPORTS.find(({ id }) => id === sport) ?? SPORTS[0];
  const {
    called,
    note,
    link,
    about = note ? [note] : [],
    facts = [],
    programs = [],
  } = details ?? {};
  const name = called ?? usual;
  return (
    <section
      id={sport}
      className="mt-4 rounded-2xl border border-line bg-paper p-5 sm:p-6"
      aria-labelledby={`${sport}-title`}
    >
      <h3
        id={`${sport}-title`}
        className="flex items-center gap-3 font-bold font-display text-[1.5rem] leading-tight"
      >
        <Icon aria-hidden="true" className="h-7 w-7 shrink-0 text-emphasis" />
        {called ?? (
          <PageLink page={`sport=${sport}`} className="hover:underline">
            {name}
          </PageLink>
        )}
      </h3>
      {/* Written over the wiki's own words, which the form had filled in. */}
      {sent?.notes ? (
        <RichText text={sent.notes} photos={sentPhotos} />
      ) : (
        about.map((words) => (
          <p key={words} className="mt-3 max-w-[44rem] text-[1.0625rem]">
            {words}
          </p>
        ))
      )}
      {sent?.equipment && (
        <p className="mt-3 text-[1.0625rem]">
          <span className="font-bold">Equipment:</span> {sent.equipment}
        </p>
      )}
      <Facts facts={facts} />
      {programs.map((program) => (
        <Program key={program.name} program={program} besides={besides} />
      ))}
      {children && programs.length > 0 ? (
        <div className="mt-6 border-line border-t pt-1">{children}</div>
      ) : (
        children
      )}
      {photos.length > 0 && <Photos photos={photos} most={2} />}
      {[programs.length > 0 ? undefined : link, sent?.link].map(
        (to) =>
          to &&
          isWebAddress(to) && (
            <a key={to} href={to} aria-label={`${name}, on their website`} className={MORE}>
              {name} on {hostOf(to)}
              <ArrowRight aria-hidden="true" className="h-4.5 w-4.5" />
            </a>
          ),
      )}
      <AddPhotos href={add} />
    </section>
  );
}
