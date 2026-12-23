import {
  ArrowRight,
  Camera,
  Check,
  Globe,
  type LucideIcon,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Zap,
} from 'lucide-react';
import { type ReactNode, Suspense, useMemo, useState } from 'react';
import type { Page } from './address';
import { CampLists } from './camp-cards';
import { campsFrom } from './camps';
import { Fact } from './facts';
import { FUNDERS } from './grants';
import { HANDCYCLES, styleOf } from './handcycles';
import { QuadFriendly } from './icons';
import { WikiMap } from './lazy-map';
import { onOldWiki } from './old-wiki';
import { type Details, detailsOf, type Equipment, withExample } from './organization-pages';
import { isPlaced, type Organization, type Place, townOf } from './organizations';
import { type Photo, Photos } from './photos';
import { dial, directions, Note, noteOf, PHONE } from './place-facts';
import { PlaceSheet } from './place-sheet';
import { Caption, Credit, isWebAddress, RichText } from './rich-text';
import { Join } from './sections';
import { type Ride, type SentPhoto, sentFor } from './sent';
import { HEADING, LINK, PageLink, suggestFor, WIDTH } from './shell';
import { isOpen, SPORTS, sportName } from './sports';

const CARD = 'rounded-2xl border border-line bg-paper p-5 sm:p-6';
/** Places shown under one program before the rest are asked for. */
const FEW = 8;
/** Of a longer first paragraph, only the first sentence leads the page. */
const LEAD = 220;
/** What says the same as another offer, and more. */
const SAYS_MORE: Readonly<Record<string, string>> = {
  Lessons: 'Handcycling lessons',
  Events: 'Handcycling events',
  'Equipment to borrow or rent': 'Handcycles to borrow or rent',
};
const nothing = () => undefined;
const placeLabel = (place: Place) => place.name ?? townOf(place);

const hostOf = (link = '') => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
/** The words that lead the page, and the rest, which is read further down. */
function introOf(about: readonly string[]): { lead?: string | undefined; more: string[] } {
  const [first = '', ...rest] = about;
  if (first.length <= LEAD) return { lead: first || undefined, more: rest };
  const end = first.search(/(?<=[.!?]) (?=\p{Lu})/u);
  if (end < 0 || end > LEAD) return { more: [...about] };
  return { lead: first.slice(0, end), more: [first.slice(end + 1), ...rest] };
}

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

/** The form for photos of the very one they have. `id` is the spreadsheet's. */
const photoForm = (organization: Organization, item: string) =>
  `${suggestFor(organization)}&item=${encodeURIComponent(item)}`;

/** What they have, also what only a photo sent of it tells. */
function withSent(equipment: readonly Equipment[], photos: readonly SentPhoto[]): Equipment[] {
  const others = [...new Set(photos.flatMap(({ item }) => item ?? []))].filter(
    (item) => !equipment.some(({ name }) => name === item),
  );
  return [
    ...equipment,
    ...others.map((name): Equipment => {
      const known = HANDCYCLES.find((one) => one.name === name);
      if (!known) return { name };
      const { slug, style, eAssist, quad } = known;
      return {
        name,
        cycle: slug,
        style: styleOf(style).name,
        ...((eAssist === 'yes' || eAssist === 'option') && { eAssist }),
        ...(quad && { quad }),
      };
    }),
  ];
}

const hostOfRide = ({ link = '' }: Ride) => hostOf(link);

/** Rides and trails people recommend, most with a map of the way on another site. */
function Rides({ rides }: { rides: readonly Ride[] }) {
  return (
    <section>
      <h2 className={HEADING}>Recommended trails and rides</h2>
      <ul className={`${CARD} mt-4 divide-y divide-line py-0 sm:py-0`}>
        {rides.map((ride) => {
          const { name, link, note } = ride;
          return (
            <li key={`${name} ${link}`} className="py-4">
              <h3 className="font-bold text-[1.1875rem] [overflow-wrap:anywhere]">
                {link && isWebAddress(link) ? (
                  <a href={link} rel="nofollow ugc" className={LINK}>
                    {name ?? `A route on ${hostOfRide(ride)}`}
                  </a>
                ) : (
                  name
                )}
              </h3>
              {note && <p className="mt-1">{note}</p>}
              {name && link && <p className="text-ink2">On {hostOfRide(ride)}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface OneEquipmentProps {
  item: Equipment;
  organization: Organization;
  /** Of the very one they have. */
  photo?: SentPhoto | undefined;
}

function OneEquipment({ item, organization, photo }: OneEquipmentProps) {
  const { name, about, style, eAssist, quad, picture, example, cycle, maker } = item;
  const page: Page | undefined = cycle
    ? `handcycle=${cycle}`
    : maker
      ? `maker=${maker}`
      : undefined;
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-line bg-paper">
      {photo ? (
        <a href={photo.src} aria-label={`${photo.description ?? name}, larger`}>
          <img
            src={photo.src}
            alt={photo.description ?? ''}
            loading="lazy"
            className="h-40 w-full bg-tint object-cover"
          />
        </a>
      ) : picture ? (
        <div className="relative">
          <img
            src={onOldWiki(picture)}
            alt=""
            loading="lazy"
            className="h-40 w-full bg-white object-contain p-2"
          />
          <span className="absolute bottom-0 left-0 rounded-tr-lg bg-tint px-2.5 py-1 text-[0.875rem] text-ink2">
            {example ? `Example: ${example}` : 'Stock photo'}
          </span>
        </div>
      ) : (
        <p className="grid h-40 place-items-center bg-tint text-ink2">No picture yet</p>
      )}
      <div className="flex grow flex-col border-line border-t p-4">
        <h3 className="font-bold text-[1.0625rem] leading-snug">
          {page ? (
            <PageLink page={page} className={LINK}>
              {name}
            </PageLink>
          ) : (
            name
          )}
        </h3>
        {(style ?? about) && <p className="mt-0.5 text-ink2">{style ?? about}</p>}
        {photo && (
          <p className="mt-2 text-[0.9375rem] text-ink2 [overflow-wrap:anywhere]">
            <Caption {...photo} />
          </p>
        )}
        {(eAssist ?? quad) && (
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            {eAssist && (
              <li className="flex items-center gap-1.5">
                <Zap aria-hidden="true" className="h-4.5 w-4.5" />
                {eAssist === 'yes' ? 'E-assist' : 'E-assist option'}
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
        <a
          href={photoForm(organization, name)}
          className={`${LINK} mt-auto inline-flex min-h-11 items-end gap-2 self-start pt-3`}
        >
          <Camera aria-hidden="true" className="h-5 w-5" />
          Add a photo
        </a>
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
function missingOf(details: Details, photo: boolean, handcycles: boolean): string[] {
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
    cycles && !handcycles && 'Which handcycles they have',
    !photo && 'A photo',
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
  const { cost, gear, season, cyclingSeason, hours, cycling } = details;
  const { address, phone, email, person, social = [], links = [] } = details;
  const { programs, others } = useMemo(() => programsOf(organization), [organization]);
  const placed = useMemo(() => places.filter(isPlaced), [places]);
  const [noMap, setNoMap] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);

  const sent = sentFor(organization);
  const { photos: sentPhotos = [], rides = [], bySport = {} } = sent;
  const equipment = withSent(details.equipment ?? [], sentPhotos).map(withExample);
  const photoOf = (item: Equipment) => sentPhotos.find((one) => one.item === item.name);
  const { lead, more } = introOf(details.about ?? []);
  // Written over what was here, so it often begins with the words that lead the page.
  const about = sent.about?.replace(lead ?? '', '').trim() ?? '';
  // "Lessons" beside "Handcycling lessons" says it twice.
  const offers = (details.offers ?? []).filter(
    (offer, _, all) => !all.includes(SAYS_MORE[offer] ?? ''),
  );
  const notes = SPORTS.flatMap(({ id }) => {
    const known = details.sports?.[id];
    return known ? [{ sport: id, ...known }] : [];
  });
  const sports = [
    ...new Set([...places.flatMap((place) => place.sports), ...notes.map(({ sport }) => sport)]),
  ];
  const shownNotes = notes.filter(({ sport }) => isOpen(sport));
  const withoutNote = sports.filter((id) => !shownNotes.some(({ sport }) => sport === id));
  const towns = [...new Set(places.map(townOf).filter(Boolean))];
  const where = [
    towns.length === 1 ? towns[0] : placed.length > 1 && `${placed.length} places`,
    programs.length > 1 && `${programs.length} programs`,
  ].filter(Boolean);
  const [first, ...rest] = details.photos ?? [];
  const [photo, ...otherPhotos]: Photo[] = [
    ...(first ? [first] : []),
    ...sentPhotos
      .filter((one) => !one.inAbout && !equipment.some((item) => photoOf(item) === one))
      .map(({ src, credit, description, item }) => ({
        src,
        from: credit,
        description: description ?? item,
      })),
    ...rest,
  ];
  const missing = missingOf(details, Boolean(photo), equipment.length > 0);
  const camps = campsFrom(day, null).filter(({ org }) => org === id);
  const funder = FUNDERS.find(
    (one) => one.name === name || hostOf(one.website) === hostOf(website),
  );
  // With no photo, the map is at the top: a single place with no name is not listed again.
  const listed =
    photo || others.length > 1 || programs.length > 0 ? others : others.filter((p) => p.name);

  const map = placed.length > 0 && !noMap && (
    <div className="relative h-full">
      <Suspense fallback={<p className="p-4 text-ink2">Loading the map…</p>}>
        <WikiMap
          places={placed}
          labelOf={placeLabel}
          onView={nothing}
          onPick={setPicked}
          onFail={() => {
            setNoMap(true);
          }}
        />
      </Suspense>
      {picked.length > 0 && (
        <PlaceSheet
          places={placed.filter((place) => picked.includes(place.id))}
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
              {photo.from ? <Credit from={photo.from} page={photo.page} /> : photo.description}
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
              {shownNotes.length > 0 && (
                <dl
                  className={`grid gap-x-8 gap-y-5 ${shownNotes.length > 1 ? 'sm:grid-cols-2' : ''}`}
                >
                  {shownNotes.map(({ sport, note, link }) => (
                    <div key={sport}>
                      <dt className="text-[1.0625rem]">
                        <PageLink page={`sport=${sport}`} className={LINK}>
                          {sportName(sport)}
                        </PageLink>
                      </dt>
                      <dd>
                        {note}{' '}
                        <a
                          href={link}
                          aria-label={`${sportName(sport)}, on their website`}
                          className="whitespace-nowrap text-emphasis underline underline-offset-2"
                        >
                          Their page
                        </a>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {withoutNote.length > 0 && (
                <ul className="mt-5 flex flex-wrap gap-2 first:mt-0">
                  {withoutNote.map((sport) => (
                    <li key={sport}>
                      {isOpen(sport) ? (
                        <PageLink
                          page={`map=${sport}`}
                          part="#map"
                          className="flex min-h-11 items-center rounded-full bg-tint px-4 font-bold text-emphasis hover:underline"
                        >
                          {sportName(sport)}
                        </PageLink>
                      ) : (
                        <span className="flex min-h-11 items-center rounded-full bg-tint px-4">
                          {sportName(sport)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {SPORTS.filter(({ id }) => bySport[id]).map(({ id, name }) => {
                const { equipment, notes, link } = bySport[id] ?? {};
                return (
                  <div key={id} className="mt-4">
                    <h3 className="font-bold">{name}</h3>
                    {notes && <p className="text-[1.0625rem]">{notes}</p>}
                    {equipment && <p className="text-[1.0625rem]">Equipment: {equipment}</p>}
                    {link && isWebAddress(link) && (
                      <a
                        href={link}
                        rel="nofollow ugc"
                        className={`${LINK} inline-flex min-h-11 items-center`}
                      >
                        More on their website
                      </a>
                    )}
                  </div>
                );
              })}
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
              {(cost ?? gear ?? season ?? cyclingSeason ?? hours) && (
                <dl className="mt-5 grid gap-x-8 gap-y-4 border-line border-t pt-5 sm:grid-cols-2">
                  {cost && <Fact name="Cost">{cost}</Fact>}
                  {gear && <Fact name="Equipment">{gear}</Fact>}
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

          {details.programs && (
            <section>
              <h2 className={HEADING}>Programs</h2>
              <ul className={`${CARD} mt-4 divide-y divide-line py-0 sm:py-0`}>
                {details.programs.map(({ name, about, link }) => (
                  <li key={name} className="py-4">
                    <h3 className="font-bold text-[1.1875rem]">
                      {link ? (
                        <a href={link} className={LINK}>
                          {name}
                        </a>
                      ) : (
                        name
                      )}
                    </h3>
                    <p className="mt-1">{about}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {rides.length > 0 && <Rides rides={rides} />}

          {links.length > 0 && (
            <section>
              <h2 className={HEADING}>Before you go</h2>
              <ul className="mt-2">
                {links.map(({ name, link }) => (
                  <li key={link}>
                    <a href={link} className={`${LINK} inline-flex min-h-11 items-center`}>
                      {name}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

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
                  <OneEquipment
                    key={item.name}
                    item={item}
                    organization={organization}
                    photo={photoOf(item)}
                  />
                ))}
              </ul>
              <p className="mt-3 text-ink2">
                {equipment.some((item) => item.picture && !item.example && !photoOf(item)) &&
                  'Stock photos show the model. '}
                {equipment.some((item) => item.example && !photoOf(item)) &&
                  'An example is one of that maker’s models, maybe not the one they have. '}
                Been there? Add a photo of the one they have.
              </p>
            </section>
          )}

          {(about !== '' || more.length > 0 || otherPhotos.length > 0) && (
            <section>
              <h2 className={HEADING}>{about !== '' || more.length > 0 ? 'About' : 'Photos'}</h2>
              {about && <RichText text={about} photos={sentPhotos} />}
              {(about ? [] : more).map((words) => (
                <p key={words} className="mt-3 max-w-[44rem] text-[1.0625rem]">
                  {words}
                </p>
              ))}
              {about !== '' && otherPhotos.length > 0 && (
                <h2 className={`${HEADING} mt-10`}>Photos</h2>
              )}
              {otherPhotos.length > 0 && <Photos photos={otherPhotos} />}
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
              {person && <li className="py-2">Ask for {person}</li>}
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
              href={suggestFor(organization)}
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
