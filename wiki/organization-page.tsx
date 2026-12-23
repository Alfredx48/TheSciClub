import {
  ArrowRight,
  Check,
  Globe,
  type LucideIcon,
  Mail,
  MapPin,
  Pencil,
  Phone,
  X,
  Zap,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useMemo, useState } from 'react';
import { CampLists } from './camp-cards';
import { campsFrom } from './camps';
import { Fact } from './facts';
import { FUNDERS } from './grants';
import { QuadFriendly } from './icons';
import { onOldWiki } from './old-wiki';
import { type Details, detailsOf, type Equipment } from './organization-pages';
import { isPlaced, type Organization, type Place, townOf } from './organizations';
import { Join } from './sections';
import { HEADING, LINK, PageLink, SUGGEST, WIDTH } from './shell';
import { sportName } from './sports';

const WikiMap = lazy(() => import('./map').then(({ WikiMap }) => ({ default: WikiMap })));

const CARD = 'rounded-2xl border border-line bg-paper p-5 sm:p-6';
/** Places shown under one program before the rest are asked for. */
const FEW = 8;
/** Of a longer first paragraph, only the first sentence leads the page. */
const LEAD = 220;
const nothing = () => undefined;

const hostOf = (link = '') => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
const dial = (phone: string) => `tel:${phone.replaceAll(/(?!^\+)\D/g, '')}`;
const directions = (words: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(words)}`;

/** The words that lead the page, and the rest, which is read further down. */
function introOf(about: readonly string[]): { lead?: string | undefined; more: string[] } {
  const [first = '', ...rest] = about;
  if (first.length <= LEAD) return { lead: first || undefined, more: rest };
  const end = first.search(/(?<=[.!?]) (?=\p{Lu})/u);
  if (end < 0 || end > LEAD) return { more: [...about] };
  return { lead: first.slice(0, end), more: [first.slice(end + 1), ...rest] };
}

const PHONE = /(\d{3}-\d{3}-\d{4})/;

/** A note, whose phone numbers can be called. */
const Note = ({ children }: { children: string }) => (
  <p className="text-ink2">
    {children.split(PHONE).map((part) =>
      PHONE.test(part) ? (
        <a key={part} href={dial(part)} className="underline underline-offset-2">
          {part}
        </a>
      ) : (
        part
      ),
    )}
  </p>
);

interface Program {
  name: string;
  link?: string | undefined;
  places: Place[];
}

/** Its programs, each with the places it meets at. Places with none named come last, together. */
function programsOf({ places }: Organization): { programs: Program[]; others: Place[] } {
  const programs = new Map<string, Program>();
  for (const place of places)
    for (const { name, link } of place.programs ?? []) {
      const found = programs.get(name);
      if (found) found.places.push(place);
      else programs.set(name, { name, link, places: [place] });
    }
  const others = places.filter(
    (place) =>
      !place.programs &&
      // The town alone says nothing next to a place that is there.
      (place.name ?? !places.some((one) => one.name && townOf(one) === townOf(place))),
  );
  return { programs: [...programs.values()], others };
}

/** When a program meets at a place, and what else to know. */
const noteOf = (details: Details, place: Place, program: string): string | undefined =>
  details.places?.[place.id]?.notes?.[program.toLowerCase()] ??
  place.programs?.find(({ name }) => name === program)?.note;

/** What is at the pin that was tapped: over the foot of the map, so that it is seen at once. */
function Picked({
  places,
  details,
  onClose,
}: {
  places: readonly Place[];
  details: Details;
  onClose: () => void;
}) {
  return (
    <div
      role="status"
      className="absolute inset-x-2 bottom-2 z-10 max-h-[calc(100%-1rem)] overflow-y-auto rounded-xl border border-line bg-paper py-3 pr-12 pl-4 text-ink shadow-lg"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute top-0.5 right-0.5 grid h-11 w-11 place-items-center rounded-full hover:bg-tint"
      >
        <X aria-hidden="true" className="h-5 w-5" />
      </button>
      <ul className="grid gap-3">
        {places.map((place) => {
          const { address } = details.places?.[place.id] ?? {};
          const town = townOf(place);
          const where = [address, place.name || address ? town : ''].filter(Boolean).join(', ');
          return (
            <li key={place.id}>
              <p className="font-bold">{place.name ?? town}</p>
              {where && (
                <a
                  href={directions(address ? where : [place.name, town].filter(Boolean).join(', '))}
                  className="underline underline-offset-2"
                >
                  {where}
                </a>
              )}
              {place.programs ? (
                <ul className="mt-1">
                  {place.programs.map(({ name, link }) => (
                    <li key={name}>
                      {link ? (
                        <a href={link} className={LINK}>
                          {name}
                        </a>
                      ) : (
                        <span className="font-bold">{name}</span>
                      )}
                      <Note>{noteOf(details, place, name) ?? ''}</Note>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-ink2">{place.sports.map(sportName).join(', ')}</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PlaceList({
  places,
  program = '',
  details,
}: {
  places: readonly Place[];
  program?: string;
  details: Details;
}) {
  const [all, setAll] = useState(false);
  const shown = all || places.length <= FEW + 1 ? places : places.slice(0, FEW);
  return (
    <>
      <ul className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {shown.map((place) => {
          const { address, phone, about } = details.places?.[place.id] ?? {};
          const town = townOf(place);
          // The only place an organization has is where its own address is.
          const only = places.length === 1 && !place.programs ? details.address : undefined;
          const note = noteOf(details, place, program);
          return (
            <li key={place.id} className="flex gap-2.5">
              <MapPin aria-hidden="true" className="mt-1 h-4.5 w-4.5 shrink-0 text-ink2" />
              <div className="min-w-0">
                <p className="font-bold">{place.name ?? town}</p>
                {!address && only && (
                  <a href={directions(only)} className="underline underline-offset-2">
                    {only}
                  </a>
                )}
                {(address ?? (!only && place.name)) && (
                  <p>
                    {address ? (
                      <a
                        href={directions([address, town].join(', '))}
                        className="underline underline-offset-2"
                      >
                        {address}
                        {place.name && `, ${town}`}
                      </a>
                    ) : (
                      town
                    )}
                  </p>
                )}
                {note && <Note>{note}</Note>}
                {about && <p className="text-ink2">{about}</p>}
                {phone && (
                  <a href={dial(phone)} className="underline underline-offset-2">
                    {phone}
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {shown.length < places.length && (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${LINK} mt-2 min-h-11`}
        >
          Show all {places.length} places
        </button>
      )}
    </>
  );
}

function OneEquipment({ item }: { item: Equipment }) {
  const { name, about, style, eAssist, quad, picture } = item;
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-line bg-paper">
      {picture ? (
        <img
          src={onOldWiki(picture)}
          alt=""
          loading="lazy"
          className="h-40 w-full bg-white object-contain p-2"
        />
      ) : (
        <p className="grid h-40 place-items-center bg-tint text-ink2">No picture yet</p>
      )}
      <div className="flex grow flex-col border-line border-t p-4">
        <h3 className="font-bold text-[1.0625rem] leading-snug">{name}</h3>
        {(style ?? about) && <p className="mt-0.5 text-ink2">{style ?? about}</p>}
        {(eAssist ?? quad) && (
          <ul className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-3">
            {eAssist && (
              <li className="flex items-center gap-1.5">
                <Zap aria-hidden="true" className="h-4.5 w-4.5" />
                {eAssist === 'yes' ? 'E-assist' : 'E-assist as an option'}
              </li>
            )}
            {quad && (
              <li className="flex items-center gap-1.5">
                <QuadFriendly className="h-4.5 w-4.5" />
                Quad friendly
              </li>
            )}
          </ul>
        )}
      </div>
    </li>
  );
}

function ContactLine({
  icon: Icon,
  href,
  children,
}: {
  icon: LucideIcon;
  href: string;
  children: ReactNode;
}) {
  return (
    <li>
      <a href={href} className="flex min-h-11 items-start gap-2.5 py-2">
        <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-ink2" />
        <span className="min-w-0 underline underline-offset-4 [overflow-wrap:anywhere]">
          {children}
        </span>
      </a>
    </li>
  );
}

/** What nobody has told us yet, for whoever reads the page and knows. */
function missingOf(details: Details): string[] {
  const notes = Object.values(details.places ?? {}).flatMap((place) =>
    Object.values(place.notes ?? {}),
  );
  const called = notes.some((note) => PHONE.test(note));
  const cycles = details.offers?.some((offer) => /^Handcycl.*(lessons|rent)/.test(offer));
  return [
    !details.cost && 'What it costs',
    !details.season &&
      !details.cyclingSeason &&
      !details.hours &&
      notes.length === 0 &&
      'Days and season',
    cycles && !details.equipment && 'Which handcycles they have',
    !details.photos && 'A photo',
    !details.phone && !details.email && !called && 'A phone number or email',
  ].filter((what) => typeof what === 'string');
}

const BUTTON =
  'flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-white px-5 font-bold hover:bg-white/10';

interface PageProps {
  organization: Organization;
  day: string;
}

/** One organization: what it offers, where, with what, and how to reach it. */
export function OrganizationPage({ organization, day }: PageProps) {
  const { id, name, website, places } = organization;
  const details = detailsOf(organization);
  const {
    photos = [],
    offers = [],
    equipment = [],
    cost,
    season,
    cyclingSeason,
    hours,
    cycling,
  } = details;
  const { address, phone, email, social = [] } = details;
  const { programs, others } = useMemo(() => programsOf(organization), [organization]);
  const placed = useMemo(() => places.filter(isPlaced), [places]);
  const [noMap, setNoMap] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);

  const { lead, more } = introOf(details.about ?? []);
  const sports = [...new Set(places.flatMap((place) => place.sports))];
  const towns = [...new Set(places.map(townOf).filter(Boolean))];
  const where = [
    towns.length === 1 ? towns[0] : placed.length > 1 && `${placed.length} places`,
    programs.length > 1 && `${programs.length} programs`,
  ].filter(Boolean);
  const [photo, ...otherPhotos] = photos;
  const camps = campsFrom(day, null).filter(({ org }) => org === id);
  const funder = FUNDERS.find(
    (one) => one.name === name || hostOf(one.website) === hostOf(website),
  );
  const missing = missingOf(details);
  // With no photo, the map is at the top: a single place with no name is not listed again.
  const listed =
    photo || others.length > 1 || programs.length > 0 ? others : others.filter((p) => p.name);

  const map = placed.length > 0 && !noMap && (
    <div className="relative h-full">
      <Suspense fallback={<p className="p-4 text-ink2">Loading the map…</p>}>
        <WikiMap
          places={placed}
          onView={nothing}
          onPick={setPicked}
          onFail={() => {
            setNoMap(true);
          }}
        />
      </Suspense>
      {picked.length > 0 && (
        <Picked
          places={placed.filter((place) => picked.includes(place.id))}
          details={details}
          onClose={() => {
            setPicked([]);
          }}
        />
      )}
    </div>
  );

  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="" part="#map" className={`${LINK} inline-flex min-h-11 items-center`}>
        All places
      </PageLink>
      <div
        className={`mt-1 overflow-hidden rounded-3xl bg-navy text-white ${photo || map ? 'lg:grid lg:min-h-96 lg:grid-cols-2' : ''}`}
      >
        <div className="p-6 sm:p-9">
          <h1 className="font-bold font-display text-[2.125rem] leading-[1.1] [overflow-wrap:anywhere] sm:text-[2.625rem]">
            {name}
          </h1>
          {where.length > 0 && <p className="mt-2 text-white/85">{where.join(' · ')}</p>}
          {lead && <p className="mt-4 max-w-[38rem] text-[1.125rem]">{lead}</p>}
          <div className="mt-6 flex flex-wrap gap-3">
            {website && (
              <a
                href={website}
                className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-gold px-6 font-bold text-on-gold hover:bg-gold-hi"
              >
                Their website
                <ArrowRight aria-hidden="true" className="h-5 w-5" />
              </a>
            )}
            {phone && (
              <a href={dial(phone)} className={BUTTON}>
                <Phone aria-hidden="true" className="h-4.5 w-4.5" />
                Call
              </a>
            )}
            {email && (
              <a href={`mailto:${email}`} className={BUTTON}>
                <Mail aria-hidden="true" className="h-4.5 w-4.5" />
                Email
              </a>
            )}
          </div>
        </div>
        {photo ? (
          <figure className="relative h-64 sm:h-80 lg:h-full">
            <img
              src={onOldWiki(photo.src)}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
            />
            <figcaption className="absolute right-0 bottom-0 rounded-tl-xl bg-navy/85 px-3 py-1.5 text-[0.875rem]">
              Photo: {photo.from}
            </figcaption>
          </figure>
        ) : (
          map && <div className="h-64 bg-tint text-ink sm:h-80 lg:h-full">{map}</div>
        )}
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_21rem] lg:items-start">
        <div className="grid min-w-0 gap-10">
          <section>
            <h2 className={HEADING}>What they offer</h2>
            <div className={`${CARD} mt-4`}>
              {sports.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {sports.map((sport) => (
                    <li key={sport}>
                      <PageLink
                        page={`sport=${sport}`}
                        className="flex min-h-11 items-center rounded-full bg-tint px-4 font-bold text-emphasis hover:underline"
                      >
                        {sportName(sport)}
                      </PageLink>
                    </li>
                  ))}
                </ul>
              )}
              {offers.length > 0 && (
                <ul className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
                  {offers.map((offer) => (
                    <li key={offer} className="flex items-start gap-2.5">
                      <Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emphasis" />
                      {offer}
                    </li>
                  ))}
                </ul>
              )}
              {(cost ?? season ?? cyclingSeason ?? hours) && (
                <dl className="mt-5 grid gap-x-8 gap-y-4 border-line border-t pt-5 sm:grid-cols-2">
                  {cost && <Fact name="Cost">{cost}</Fact>}
                  {season && <Fact name="When">{season}</Fact>}
                  {cyclingSeason && <Fact name="Handcycling season">{cyclingSeason}</Fact>}
                  {hours && (
                    <Fact name="Hours">
                      {hours.map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </Fact>
                  )}
                </dl>
              )}
            </div>
          </section>

          {(programs.length > 0 || listed.length > 0) && (
            <section id="places">
              <h2 className={HEADING}>
                {programs.length > 0 ? 'Programs' : listed.length > 1 ? 'Places' : 'Where'}
              </h2>
              {photo && map && (
                <div className="mt-4 h-72 overflow-hidden rounded-2xl border border-line bg-tint">
                  {map}
                </div>
              )}
              <div className={`${CARD} mt-4 divide-y divide-line py-0 sm:py-0`}>
                {programs.map((program) => (
                  <section key={program.name} className="py-5">
                    <h3 className="flex flex-wrap items-baseline justify-between gap-x-6 font-bold text-[1.1875rem]">
                      {program.link ? (
                        <a href={program.link} className={LINK}>
                          {program.name}
                        </a>
                      ) : (
                        program.name
                      )}
                      {program.places.length > 1 && (
                        <span className="font-normal text-[1rem] text-ink2">
                          {program.places.length} places
                        </span>
                      )}
                    </h3>
                    <PlaceList places={program.places} program={program.name} details={details} />
                  </section>
                ))}
                {listed.length > 0 && (
                  <section className="py-5">
                    {programs.length > 0 && (
                      <h3 className="font-bold text-[1.1875rem]">Also here</h3>
                    )}
                    <PlaceList places={listed} details={details} />
                  </section>
                )}
              </div>
            </section>
          )}

          {equipment.length > 0 && (
            <section>
              <h2 className={HEADING}>Equipment you can use there</h2>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {equipment.map((item) => (
                  <OneEquipment key={item.name} item={item} />
                ))}
              </ul>
              <p className="mt-3 text-ink2">
                The pictures show each model. Theirs may look different.
              </p>
            </section>
          )}

          {(more.length > 0 || otherPhotos.length > 0) && (
            <section>
              <h2 className={HEADING}>{more.length > 0 ? 'About' : 'Photos'}</h2>
              {more.map((words) => (
                <p key={words} className="mt-3 max-w-[44rem] text-[1.0625rem]">
                  {words}
                </p>
              ))}
              {otherPhotos.map(({ src, from }) => (
                <figure key={src} className="mt-4 max-w-[34rem]">
                  <img
                    src={onOldWiki(src)}
                    alt=""
                    loading="lazy"
                    className="max-h-96 w-full rounded-2xl object-cover"
                  />
                  <figcaption className="mt-1.5 text-[0.9375rem] text-ink2">
                    Photo: {from}
                  </figcaption>
                </figure>
              ))}
            </section>
          )}

          {camps.length > 0 && (
            <section id="camps">
              <h2 className={HEADING}>Their camps</h2>
              <CampLists coming={camps} before={[]} />
            </section>
          )}
        </div>

        <aside className="grid gap-4">
          <section className={CARD}>
            <h2 className="font-bold font-display text-[1.375rem]">Contact</h2>
            <ul className="mt-2">
              {phone && (
                <ContactLine icon={Phone} href={dial(phone)}>
                  {phone}
                </ContactLine>
              )}
              {email && (
                <ContactLine icon={Mail} href={`mailto:${email}`}>
                  {email}
                </ContactLine>
              )}
              {website && (
                <ContactLine icon={Globe} href={website}>
                  {hostOf(website)}
                </ContactLine>
              )}
              {cycling && (
                <ContactLine icon={Globe} href={cycling}>
                  Their handcycling page
                </ContactLine>
              )}
              {address && (
                <ContactLine icon={MapPin} href={directions(address)}>
                  {address}
                </ContactLine>
              )}
            </ul>
            {social.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-x-5 border-line border-t pt-2">
                {social.map(({ name: network, link }) => (
                  <li key={network}>
                    <a href={link} className={`${LINK} flex min-h-11 items-center`}>
                      {network}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {funder && (
            <section className={CARD}>
              <h2 className="font-bold font-display text-[1.375rem]">They give grants</h2>
              <p className="mt-1.5">When to apply, how much, and what to prepare.</p>
              <PageLink
                page={`grant=${funder.id}`}
                className={`${LINK} mt-1 inline-flex min-h-11 items-center`}
              >
                See their grants
              </PageLink>
            </section>
          )}
          <section className="rounded-2xl border-2 border-gold bg-paper p-5 sm:p-6">
            <h2 className="font-bold font-display text-[1.375rem]">
              {missing.length > 0 ? 'Can you fill these in?' : 'Something wrong?'}
            </h2>
            {missing.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {missing.map((what) => (
                  <li key={what}>{what}</li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-ink2">
              Anyone can change this page, without an account. We check it first.
            </p>
            <a
              href={`${SUGGEST}?org=${id}`}
              className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint"
            >
              <Pencil aria-hidden="true" className="h-4.5 w-4.5" />
              Correct or add something
            </a>
          </section>
        </aside>
      </div>
      <Join />
    </main>
  );
}
