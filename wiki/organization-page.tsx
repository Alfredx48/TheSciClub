import { ArrowRight, Camera, Mail, MapPin, Phone } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import { CampLists } from './camp-cards';
import { campsFrom } from './camps';
import { ContactCard, FillIn, hostOf } from './contact-card';
import { timeWords } from './dates';
import { EquipmentCards } from './equipment-cards';
import { Fact } from './facts';
import { GrantBrief } from './grant-cards';
import { funderBehind } from './grants';
import { HANDCYCLES, styleOf } from './handcycles';
import { detailsOf } from './known';
import { LatestNews } from './latest-news';
import { WikiMap } from './lazy-map';
import { MapCredit } from './map-credit';
import { postsOf } from './news';
import { together } from './order';
import { isPlaced, type Organization, type Place, townOf } from './organization';
import { type Details, type Equipment, isForCycling, withExample } from './organization-pages';
import { type Photo, Photos } from './photos';
import { dial, directions, Note, noteOf, PHONE } from './place-facts';
import { PlaceSheet } from './place-sheet';
import { Credit, isWebAddress, RichText } from './rich-text';
import { Join } from './sections';
import { type Ride, type SentPhoto, sentFor } from './sent';
import { HEADING, LINK, PageLink, photosIn, suggestFor, WIDTH } from './shell';
import { SportBox } from './sport-box';
import { Checks, SportPart } from './sport-part';
import { nameThere } from './sport-there';
import { isOpen, SPORTS, type SportId } from './sports';
import { Upcoming } from './upcoming';
import { Videos } from './video';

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

/** What they have, also what only a photo sent of it tells. */
function withSent(equipment: readonly Equipment[], photos: readonly SentPhoto[]): Equipment[] {
  // Of another sport's, the photo is shown with that sport.
  const others = [
    ...new Set(photos.flatMap(({ item, sport }) => (item && !sport ? item : []))),
  ].filter((item) => !equipment.some(({ name }) => name === item));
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

/** What nobody has told us yet, for whoever reads the page and knows. */
function missingOf(details: Details, photo: boolean, handcycles: boolean): string[] {
  const notes = Object.values(details.places ?? {}).flatMap((place) =>
    Object.values(place.notes ?? {}),
  );
  const called = notes.some((note) => PHONE.test(note));
  const cycles = details.offers?.some((offer) => /^Handcycl.*(lessons|rent)/.test(offer));
  const everySport = Object.values(details.sports ?? {});
  const told = (what: string) =>
    everySport.length > 0 &&
    everySport.every(({ facts }) => facts?.some(({ name }) => name === what));
  return [
    !details.cost && !told('Cost') && 'What it costs',
    !details.season &&
      !told('When') &&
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
  const { id, slug, name, website, places } = organization;
  const details = detailsOf(organization);
  const { cost, gear, season, cyclingSeason, hours, cycling } = details;
  const { address, phone, email, person, social = [], links = [] } = details;
  const { programs, others } = useMemo(() => programsOf(organization), [organization]);
  const placed = useMemo(() => places.filter(isPlaced), [places]);
  const [noMap, setNoMap] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);

  const sent = sentFor(organization);
  const { photos: sentPhotos = [], rides = [], bySport = {} } = sent;
  const equipment = together(withSent(details.equipment ?? [], sentPhotos).map(withExample));
  const photoOf = (item: Equipment) => sentPhotos.find((one) => one.item === item.name);
  const { lead, more } = introOf(details.about ?? []);
  // Written over what was here, so it often begins with the words that lead the page.
  const about = (
    lead && sent.about?.startsWith(lead) ? sent.about.slice(lead.length) : (sent.about ?? '')
  ).trim();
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
  const towns = [...new Set(places.map(townOf).filter(Boolean))];
  const where = [
    towns.length === 1 ? towns[0] : placed.length > 1 && `${placed.length} places`,
    programs.length > 1 && `${programs.length} programs`,
  ].filter(Boolean);
  const [first, ...rest] = (details.photos ?? []).map((one) => ({
    ...one,
    page: one.page ?? social.find(({ name: network }) => network === one.from)?.link,
  }));
  const [photo, ...otherPhotos]: Photo[] = [
    ...(first ? [first] : []),
    ...sentPhotos
      .filter((one) => !one.inAbout && !equipment.some((item) => photoOf(item) === one))
      .map(({ src, credit, description, item, sport }) => ({
        src,
        from: credit,
        description: description ?? item,
        sport,
      })),
    ...rest,
  ];
  // Handcycling's own offers and handcycles are told under cycling, not after the other sports.
  const cyclingShown = sports.includes('cycling');
  const offersIn = (part: 'cycling' | 'other') =>
    offers.filter((offer) => (cyclingShown && /^handcycl/i.test(offer)) === (part === 'cycling'));
  const rentals = cyclingShown ? equipment.filter(isForCycling) : [];
  const otherEquipment = equipment.filter((item) => !rentals.includes(item));
  const form = suggestFor(organization);
  const photosOf = (sport: SportId) => otherPhotos.filter((one) => one.sport === sport);
  // A sport with something to tell has its own part; the others are only named.
  const parts = SPORTS.map(({ id }) => id).filter(
    (id) =>
      isOpen(id) &&
      sports.includes(id) &&
      (details.sports?.[id] ??
        bySport[id] ??
        (photosOf(id).length > 0 ||
          (id === 'cycling' && (rentals.length > 0 || offersIn('cycling').length > 0)))),
  );
  const plain = sports.filter((id) => !parts.includes(id));
  const gallery = otherPhotos.filter(({ sport }) => !sport || !parts.includes(sport));
  const missing = missingOf(details, Boolean(photo), equipment.length > 0);
  const camps = campsFrom(day, null).filter(({ org }) => org === id);
  const funder = funderBehind(organization);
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
        All organizations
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
          <SportBox
            organization={slug}
            sports={sports}
            told={parts.length > 0}
            details={details.sports}
            about={details.about}
          />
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
            <img src={photo.src} alt="" className="absolute inset-0 h-full w-full object-cover" />
            {gallery.length === 0 && (
              <a
                href={photosIn(form)}
                className="absolute top-3 right-3 flex min-h-11 items-center gap-2 rounded-full bg-navy/85 px-4 font-bold hover:underline"
              >
                <Camera aria-hidden="true" className="h-5 w-5" />
                Add photos
              </a>
            )}
            <figcaption className="absolute right-0 bottom-0 rounded-tl-xl bg-navy/85 px-3 py-1.5 text-[0.875rem]">
              {photo.from ? <Credit from={photo.from} page={photo.page} /> : photo.description}
            </figcaption>
          </figure>
        ) : (
          map && <div className="h-64 bg-tint text-ink sm:h-80 lg:h-full">{map}</div>
        )}
      </div>
      {!photo && map && <MapCredit />}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_21rem] lg:items-start">
        <div className="grid min-w-0 gap-10">
          {funder && (
            <section id="grants">
              <h2 className={HEADING}>
                {funder.grants.length === 1 ? 'Their grant' : 'Their grants'}
              </h2>
              {funder.grants.map((grant) => (
                <GrantBrief key={grant.name} funder={funder} grant={grant} day={day} />
              ))}
              <PageLink
                page={`grant=${funder.id}`}
                part="#stack"
                className={`${LINK} mt-3 inline-flex min-h-11 items-center`}
              >
                Other grants to add to theirs
              </PageLink>
            </section>
          )}

          {gallery.length > 0 && (
            <section>
              <h2 className={HEADING}>Photos</h2>
              <Photos photos={gallery} most={4} add={photosIn(form)} />
            </section>
          )}

          {details.videos && (
            <section>
              <h2 className={HEADING}>Videos</h2>
              <Videos videos={details.videos} />
            </section>
          )}

          {/* With nothing more to tell of any, the box at the top has said it all. */}
          {parts.length > 0 && (
            <section>
              <h2 className={HEADING}>What you can do there</h2>
              {parts.map((sport) => (
                <SportPart
                  key={sport}
                  sport={sport}
                  details={details.sports?.[sport]}
                  sent={bySport[sport]}
                  sentPhotos={sentPhotos}
                  photos={photosOf(sport)}
                  besides={photo?.src}
                  add={photosIn(`${form}&sport=${sport}`)}
                >
                  {sport === 'cycling' && (
                    <>
                      <Checks offers={offersIn('cycling')} />
                      {cyclingSeason && (
                        <p className="mt-3">
                          <span className="font-bold">When:</span> {cyclingSeason}
                        </p>
                      )}
                      {rentals.length > 0 && (
                        <>
                          <h4 className="mt-6 font-bold text-[1.125rem]">Handcycles they have</h4>
                          <EquipmentCards
                            equipment={rentals}
                            organization={organization}
                            photoOf={photoOf}
                          />
                        </>
                      )}
                    </>
                  )}
                </SportPart>
              ))}
              {plain.length > 0 && (
                <div className={`${CARD} mt-4`}>
                  <p className="font-bold">Also offered</p>
                  <p className="mt-1 mb-3 text-ink2">
                    We don’t have the details yet.{' '}
                    <a href={form} className={LINK}>
                      Add them
                    </a>
                  </p>
                  <ul className="flex flex-wrap gap-2">
                    {plain.map((sport) => (
                      <li key={sport} id={sport}>
                        {isOpen(sport) ? (
                          <PageLink
                            page={`map=${sport}`}
                            part="#map"
                            className="flex min-h-11 items-center rounded-full bg-tint px-4 font-bold text-emphasis hover:underline"
                          >
                            {nameThere(sport, undefined, details.about)}
                          </PageLink>
                        ) : (
                          <span className="flex min-h-11 items-center rounded-full bg-tint px-4">
                            {nameThere(sport, undefined, details.about)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {(offersIn('other').length > 0 || (cost ?? gear ?? season ?? hours)) && (
            <section>
              <h2 className={HEADING}>Good to know</h2>
              <div className={`${CARD} mt-4`}>
                <Checks offers={offersIn('other')} />
                {(cost ?? gear ?? season ?? hours) && (
                  <dl className="mt-5 grid gap-x-8 gap-y-4 first:mt-0 sm:grid-cols-2">
                    {cost && <Fact name="Cost">{cost}</Fact>}
                    {gear && <Fact name="Equipment">{gear}</Fact>}
                    {season && <Fact name="When">{season}</Fact>}
                    {hours && (
                      <Fact name="Hours">
                        {hours.map((line) => (
                          <span key={timeWords(line)} className="block">
                            {timeWords(line)}
                          </span>
                        ))}
                      </Fact>
                    )}
                  </dl>
                )}
              </div>
            </section>
          )}

          <Upcoming organization={organization} day={day} />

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
                      {name === 'Their page about it' ? `More on ${hostOf(link)}` : name}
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
                <>
                  <div className="mt-4 h-72 overflow-hidden rounded-2xl border border-line bg-tint">
                    {map}
                  </div>
                  <MapCredit />
                </>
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

          {otherEquipment.length > 0 && (
            <section>
              <h2 className={HEADING}>Equipment you can use there</h2>
              <EquipmentCards
                equipment={otherEquipment}
                organization={organization}
                photoOf={photoOf}
              />
            </section>
          )}

          {(about !== '' || more.length > 0) && (
            <section>
              <h2 className={HEADING}>About</h2>
              {about && <RichText text={about} photos={sentPhotos} />}
              {(about ? [] : more).map((words) => (
                <p key={words} className="mt-3 max-w-[44rem] text-[1.0625rem]">
                  {words}
                </p>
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
          <ContactCard
            phone={phone}
            email={email}
            contact={details.contact}
            person={person}
            website={website}
            cycling={cycling}
            address={address}
            social={social}
          />
          <FillIn missing={missing} href={form} />
          <LatestNews posts={postsOf(organization, details)} name={name} />
        </aside>
      </div>
      <Join />
    </main>
  );
}
