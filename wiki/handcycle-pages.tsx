import { ArrowRight, Factory, FileText } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import { ContactCard, FillIn, hostOf } from './contact-card';
import makerPhotos from './data/maker-photos.json';
import products from './data/maker-products.json';
import { Dealers, Sources } from './dealers';
import { EQUIPPED, type Equipped } from './equipped';
import { ItemCards, KEY_FACTS, KeyFacts } from './guide-cards';
import {
  HandcycleCards,
  Lineup,
  Picture,
  ProsAndCons,
  StyleCards,
  StylePicture,
  TagNoteFor,
  Tags,
} from './handcycle-cards';
import {
  HANDCYCLES,
  type Handcycle,
  handcycleOf,
  ofStyle,
  priceRange,
  STYLES,
  type Style,
  styleOf,
} from './handcycles';
import { ITEMS } from './items';
import { WikiMap } from './lazy-map';
import { makerDetailsOf } from './maker-details';
import { MapCredit } from './map-credit';
import { byKind, inOrder, othersNear } from './order';
import {
  byOrganization,
  isPlaced,
  makerOf,
  type Organization,
  organizationFrom,
  type Place,
  pageOf,
  townOf,
} from './organization';
import { type Photo, Photos } from './photos';
import { directions } from './place-facts';
import { About } from './rich-text';
import { Join, Paying } from './sections';
import { photosSentOf } from './sent';
import {
  HEADING,
  LINK,
  PageLink,
  photosIn,
  SUGGEST,
  suggestForHandcycle,
  suggestForMaker,
  WIDTH,
} from './shell';
import { Videos } from './video';
import { useVisit } from './visit';

const TITLE =
  'font-bold font-display text-[2.125rem] leading-[1.1] [overflow-wrap:anywhere] sm:text-[2.625rem]';
const nameOf = ({ organization }: Place) => organization.name;
const nothing = () => undefined;
const PHOTOS: Readonly<Record<string, readonly Photo[]>> = makerPhotos;

const WHO_HAS = EQUIPPED.map(({ row, has }) => ({ places: organizationFrom(row).places, has }));

/** The places that have one of these: those named, else where the organization takes people cycling. */
function having(is: (item: Equipped['has'][number]) => boolean): Place[] {
  return WHO_HAS.flatMap(({ places, has }) => {
    const theirs = has.filter(is);
    if (theirs.length === 0) return [];
    if (theirs.every(({ at }) => at))
      return places.filter(({ id }) => theirs.some(({ at }) => at?.includes(id)));
    const cycling = places.filter(({ sports }) => sports.includes('cycling'));
    return cycling.length > 0 ? cycling : places;
  });
}

interface WhereProps {
  title: string;
  /** Who has one to ride. */
  riding: readonly Place[];
  makers: readonly Organization[];
  /** Not listed on the maker's own page. */
  own?: boolean;
  /** Who has one is not collected for this. */
  makersOnly?: boolean;
  /** The form's address, for one model. */
  add?: string;
}

/** Who has one and who makes it, on a map and listed, with a way to be added. */
export function Where({ title, riding, makers, own, makersOnly, add = SUGGEST }: WhereProps) {
  const [failed, setFailed] = useState(false);
  const placed = useMemo(
    () => [...riding, ...makers.flatMap(({ places }) => places)].filter(isPlaced),
    [riding, makers],
  );
  const [visit, choices] = useVisit(placed);
  return (
    <section id="where" className="mt-14 sm:mt-16">
      <h2 className={HEADING}>{title}</h2>
      <div className="mt-5 overflow-hidden rounded-2xl border border-line bg-paper lg:grid lg:min-h-[26rem] lg:grid-cols-[1fr_23rem]">
        {placed.length > 0 && !failed && (
          <div className="h-[21rem] bg-tint sm:h-[26rem] lg:h-full">
            <Suspense fallback={<p className="p-4 text-ink2">Loading the map…</p>}>
              <WikiMap
                places={placed}
                sport="cycling"
                labelOf={nameOf}
                onView={nothing}
                onPick={visit}
                onFail={() => {
                  setFailed(true);
                }}
              />
            </Suspense>
          </div>
        )}
        <div className="border-line border-t p-5 lg:max-h-[35rem] lg:overflow-y-auto lg:border-t-0 lg:border-l">
          {!makersOnly && (
            <>
              <h3 className="font-bold text-[1.125rem]">Programs that have one</h3>
              {riding.length === 0 ? (
                <p className="mt-1">We don’t know of anybody yet.</p>
              ) : (
                <Named groups={byOrganization(riding)} />
              )}
            </>
          )}
          {makers.length > 0 && !own && (
            <>
              <h3 className="mt-5 font-bold text-[1.125rem] first:mt-0">
                {makers.length === 1 ? 'Made by' : 'Makers'}
              </h3>
              <Named groups={makers.map((maker) => [maker, maker.places])} />
            </>
          )}
        </div>
      </div>
      {placed.length > 0 && !failed && <MapCredit />}
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        {makersOnly
          ? 'Do you make one?'
          : own
            ? 'Have one that people can try?'
            : 'Have one that people can ride, or do you make one?'}
        <a
          href={add}
          className="inline-flex min-h-12 items-center gap-2 rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint"
        >
          Add yours
          <ArrowRight aria-hidden="true" className="h-4.5 w-4.5" />
        </a>
      </p>
      {choices}
    </section>
  );
}

/** How many are named before the rest are asked for. */
const MOST = 12;

function Named({ groups }: { groups: readonly [Organization, readonly Place[]][] }) {
  const [all, setAll] = useState(false);
  const shown = all || groups.length <= MOST + 3 ? groups : groups.slice(0, MOST);
  return (
    <ul className="mt-1.5 grid gap-2.5">
      {shown.map(([organization, places]) => {
        const towns = [...new Set(places.map(townOf).filter(Boolean))];
        return (
          <li key={organization.id}>
            <PageLink page={pageOf(organization)} className={LINK}>
              {organization.name}
            </PageLink>
            {towns.length > 0 && (
              <span className="block text-ink2">
                {towns.length > 2 ? `${places.length} places` : towns.join(' and ')}
              </span>
            )}
          </li>
        );
      })}
      {shown.length < groups.length && (
        <li>
          <button
            type="button"
            className={`${LINK} inline-flex min-h-11 items-center`}
            onClick={() => {
              setAll(true);
            }}
          >
            Show all {groups.length} organizations
          </button>
        </li>
      )}
    </ul>
  );
}

const makersOf = (cycles: readonly Handcycle[]): Organization[] =>
  [...new Set(cycles.map(({ maker }) => maker))].flatMap((slug) => makerOf(slug) ?? []);

/** "Other prone handcycles": the rest of one type, by name. */
function othersOf({ name }: Style): string {
  const [kind = name, rest] = name.split(', ');
  const lower = kind.toLowerCase();
  if (/trike$|ATV$/.test(kind)) return `Other ${lower.replace('atv', 'ATV')}s`;
  return `Other ${lower} handcycles${rest ? ` with ${rest}` : ''}`;
}

/** One type: what is good and bad about it, what it costs, its models and where to find one. */
export function StylePage({ style }: { style: Style }) {
  const { id, name, about, picture, shows } = style;
  const cycles = ofStyle(id);
  const range = priceRange(cycles);
  const { riding, makers } = useMemo(
    () => ({
      riding: having(
        (item) =>
          item.style === name || (item.cycle ? handcycleOf(item.cycle)?.style === id : false),
      ),
      makers: makersOf(ofStyle(id)),
    }),
    [id, name],
  );
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink
        page="sport=cycling"
        part="#types"
        className={`${LINK} inline-flex min-h-11 items-center`}
      >
        All types
      </PageLink>
      <div className="mt-1 overflow-hidden rounded-3xl border border-line bg-paper lg:grid lg:grid-cols-[1fr_27rem]">
        <div className="p-5 sm:p-8">
          <h1 className={`${TITLE} text-emphasis`}>{name}</h1>
          <p className="mt-3 max-w-[42rem] text-[1.125rem]">{about}</p>
          {range && (
            <p className="mt-4">
              <span className="font-bold text-[1.25rem]">{range}</span>
              <span className="block text-ink2">New, before options</span>
            </p>
          )}
          <div className="mt-5">
            <ProsAndCons style={style} />
          </div>
        </div>
        <StylePicture
          id={id}
          picture={picture}
          shows={shows}
          className="h-60 w-full border-line border-t lg:h-full lg:border-t-0 lg:border-l"
        />
      </div>
      <section id="models" className="mt-14 sm:mt-16">
        <h2 className={HEADING}>{cycles.length === 1 ? 'The model' : `${cycles.length} models`}</h2>
        <HandcycleCards handcycles={inOrder(cycles)} />
        <TagNoteFor handcycles={cycles} />
      </section>
      <Where title="Where to try one" riding={riding} makers={makers} />
      <section className="mt-14 sm:mt-16">
        <h2 className={HEADING}>Other types of handcycles</h2>
        <StyleCards except={id} />
      </section>
      <Paying />
      <Join />
    </main>
  );
}

const E_ASSIST = {
  yes: 'Yes',
  option: 'Optional',
  no: 'No',
  motor: 'Needs its motor to move, no crank',
  gravity: 'No motor or crank, rolls downhill',
};

/** One model: what it is, what it costs, who makes it and where to ride one. */
export function HandcyclePage({ handcycle }: { handcycle: Handcycle }) {
  const { slug, name, about, price, checked, note } = handcycle;
  const photos = [...photosSentOf(`handcycle-${slug}`), ...(handcycle.photos ?? [])];
  const {
    eAssist,
    quad,
    suspension,
    link,
    specs,
    sources = [],
    documents = [],
    videos = [],
    dealers = [],
  } = handcycle;
  const style = styleOf(handcycle.style);
  const maker = makerOf(handcycle.maker);
  const { riding, makers } = useMemo(
    () => ({ riding: having(({ cycle }) => cycle === slug), makers: makersOf([handcycle]) }),
    [slug, handcycle],
  );
  const others = othersNear(handcycle, ofStyle(style.id));
  const facts: [string, string][] = [
    ...(eAssist ? [['E-assist', E_ASSIST[eAssist]] as [string, string]] : []),
    ...(quad ? [['Quad controls or grips', 'Yes'] as [string, string]] : []),
    ...(suspension && !specs?.Suspension ? [['Suspension', 'Yes'] as [string, string]] : []),
    ...Object.entries(specs ?? {}).filter(([what]) => !KEY_FACTS.some((one) => one === what)),
  ];
  const update = suggestForHandcycle(handcycle);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink
        page={`handcycles=${style.id}`}
        className={`${LINK} inline-flex min-h-11 items-center`}
      >
        {style.name}
      </PageLink>
      <div className="mt-1 overflow-hidden rounded-3xl border border-line bg-paper lg:grid lg:grid-cols-2">
        <Picture handcycle={handcycle} className="h-64 w-full sm:h-80 lg:h-full lg:min-h-96" />
        <div className="border-line border-t p-5 sm:p-8 lg:border-t-0 lg:border-l">
          <h1 className={`${TITLE} text-emphasis`}>{name}</h1>
          {maker && (
            <p className="mt-2">
              Made by{' '}
              <PageLink page={`maker=${maker.slug}`} className={LINK}>
                {maker.name}
              </PageLink>
            </p>
          )}
          {price && (
            <p className="mt-4">
              <span className="font-bold text-[1.25rem]">{price}</span>
              {checked && <span className="block text-ink2">Price checked in {checked}</span>}
            </p>
          )}
          <KeyFacts specs={specs} />
          <div className="mt-3">
            <Tags handcycle={handcycle} explain />
          </div>
          {note && <p className="mt-4 rounded-xl bg-tint px-4 py-3">{note}</p>}
          <About of={`handcycle-${slug}`} words={about} className="mt-4" />
          <div className="mt-5 flex flex-wrap gap-3">
            {link && (
              <a
                href={link}
                className="flex min-h-12 items-center gap-2 rounded-full bg-gold px-6 font-bold text-on-gold hover:bg-gold-hi"
              >
                Where it is sold
                <ArrowRight aria-hidden="true" className="h-5 w-5" />
              </a>
            )}
            <a
              href={update}
              className="flex min-h-12 items-center rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint"
            >
              Add photos or details
            </a>
          </div>
        </div>
      </div>
      {photos.length > 0 && (
        <div className="mt-8 max-w-[56rem]">
          <Photos photos={photos} most={4} add={photosIn(update)} />
        </div>
      )}
      {/* One alone is among the tags already. */}
      {facts.length > 1 && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>Details</h2>
          <dl className="mt-5 grid gap-x-10 rounded-2xl border border-line bg-paper px-5 py-2 sm:px-6 lg:grid-cols-2">
            {facts.map(([what, value]) => (
              <div
                key={what}
                className="border-line border-b py-3 last:border-b-0 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4"
              >
                <dt className="font-bold">{what}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <Sources sources={sources} />
        </section>
      )}
      {documents.length > 0 && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>Manuals and spec sheets</h2>
          <ul className="mt-3">
            {documents.map(({ title, url, kind }) => (
              <li key={url}>
                <a href={url} className={`${LINK} inline-flex min-h-11 items-center gap-2`}>
                  <FileText aria-hidden="true" className="h-5 w-5 shrink-0" />
                  {title}
                </a>
                {kind && !title.toLowerCase().includes(kind) && (
                  <span className="text-ink2"> ({kind})</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {videos.length > 0 && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>Videos</h2>
          <Videos videos={videos} />
        </section>
      )}
      {dealers.length > 0 && <Dealers dealers={dealers} />}
      {others.length > 0 && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>{othersOf(style)}</h2>
          <HandcycleCards handcycles={others.slice(0, 6)} />
          {others.length > 6 && (
            <PageLink
              page={`handcycles=${style.id}`}
              part="#models"
              className={`${LINK} mt-4 inline-flex min-h-11 items-center`}
            >
              See all {others.length + 1} models
            </PageLink>
          )}
        </section>
      )}
      {maker && <FromMaker maker={maker} except={slug} />}
      <Where title="Where to try one" riding={riding} makers={makers} add={update} />
      <Paying />
      <Join />
    </main>
  );
}

/** On a product's page: what else its maker makes, each a card that opens its own page. */
export function FromMaker({ maker, except }: { maker: Organization; except: string }) {
  const cycles = HANDCYCLES.filter(
    (one) => one.maker === (SELLS[maker.slug] ?? maker.slug) && one.slug !== except,
  );
  const items = byKind(
    ITEMS.filter((item) => item.maker === maker.slug && !item.cycle && item.slug !== except),
  );
  if (cycles.length === 0 && items.length === 0) return null;
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>
        More from{' '}
        <PageLink page={pageOf(maker)} className="underline underline-offset-4">
          {maker.name}
        </PageLink>
      </h2>
      {cycles.length > 0 && <HandcycleCards handcycles={inOrder(cycles).slice(0, 6)} />}
      {items.length > 0 && <ItemCards items={items} />}
      {cycles.length > 6 && (
        <PageLink page={pageOf(maker)} className={`${LINK} mt-4 inline-flex min-h-11 items-center`}>
          See all {cycles.length + items.length} from {maker.name}
        </PageLink>
      )}
    </section>
  );
}

/** Sold in the United States under its own name, and made by the other. */
const SELLS: Readonly<Record<string, string>> = { 'carbonbike-usa': 'carbonbike' };

interface Product {
  name: string;
  /** What it is, in a word or two. */
  kind?: string;
  about?: string;
  price?: string;
  link?: string;
}
const PRODUCTS: Readonly<Record<string, readonly Product[]>> = products;

/** A price list. Each name leads to where it is sold. */
function Products({ title, products }: { title: string; products: readonly Product[] }) {
  return (
    <section>
      <h2 className={HEADING}>{title}</h2>
      <ul className="mt-5 grid rounded-2xl border border-line bg-paper px-4 sm:px-6">
        {products.map(({ name, kind, about, price, link }) => (
          <li
            key={`${name} ${about}`}
            className="grid grid-cols-[1fr_auto] items-baseline gap-x-5 border-line border-b py-3 last:border-b-0"
          >
            <div className="min-w-0 max-w-[44rem]">
              <h3 className="font-bold text-[1.0625rem] [overflow-wrap:anywhere]">
                {link ? (
                  <a href={link} className={`${LINK} inline-block py-1`}>
                    {name}
                  </a>
                ) : (
                  name
                )}
              </h3>
              <p className="text-ink2">{[kind, about].filter(Boolean).join(': ')}</p>
            </div>
            <p
              className={`max-w-[8.5rem] text-right sm:max-w-none ${price ? 'font-bold text-[1.125rem]' : 'text-ink2'}`}
            >
              {price ?? 'Ask for a quote'}
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-ink2">Prices from November 2026. Ask before you buy.</p>
    </section>
  );
}

/** A maker's handcycles, those of one type together, in the guide's order. */
function ByType({ title, cycles }: { title: string; cycles: readonly Handcycle[] }) {
  const types = STYLES.map((style) => ({
    style,
    models: cycles.filter((one) => one.style === style.id),
  })).filter(({ models }) => models.length > 0);
  return (
    <section>
      <h2 className={HEADING}>{title}</h2>
      {types.map(({ style: { id, name, about }, models }) => (
        <section key={id} className="mt-6 first-of-type:mt-4">
          <h3 className="font-bold font-display text-[1.375rem]">
            <PageLink page={`handcycles=${id}`} className={LINK}>
              {name}
            </PageLink>
          </h3>
          <p className="mt-1 text-ink2">{about}</p>
          <Lineup handcycles={models} />
        </section>
      ))}
      <TagNoteFor handcycles={cycles} />
    </section>
  );
}

/** Who makes something: what they sell and for how much, and where they are. */
export function MakerPage({ maker }: { maker: Organization }) {
  const { name, slug, website, makes = [], note, places } = maker;
  const { about = [], aboutFrom, founded, videos = [], ...contact } = makerDetailsOf(slug);
  const cycles = HANDCYCLES.filter((one) => one.maker === (SELLS[slug] ?? slug));
  const riding = useMemo(() => {
    const made = new Set(cycles.map((one) => one.slug));
    return having(({ cycle, name: item, maker: by }) =>
      cycle ? made.has(cycle) : by === slug || item === name,
    );
  }, [cycles, name, slug]);
  const [place] = places;
  const photos = [...photosSentOf(maker.id), ...(PHOTOS[slug] ?? [])];
  const town = place ? townOf(place) : '';
  const address = [place?.street, town].filter(Boolean).join(', ');
  const items = byKind(ITEMS.filter((item) => item.maker === slug && !item.cycle));
  const listed = (PRODUCTS[slug] ?? []).filter(
    (product) => ![...items, ...cycles].some((item) => item.name.endsWith(product.name)),
  );
  const kinds = [...new Set(listed.map(({ kind }) => kind))];
  const products = kinds.flatMap((kind) =>
    inOrder(listed.filter((one) => one.kind === kind).map((one) => ({ ...one, maker: slug }))),
  );
  // A trike pedaled by foot is no handcycle, and is listed apart.
  const handed = cycles.filter(({ style }) => style !== 'recumbent-trike');
  const trikes = cycles.filter(({ style }) => style === 'recumbent-trike');
  const [first] = [...handed, ...trikes].filter(({ picture }) => picture);
  const range = priceRange(cycles);
  const sold = cycles.filter(({ price }) => !price?.startsWith('Discontinued')).length;
  const sells = [
    sold > 0 && `${sold} ${sold === 1 ? 'model' : 'models'}`,
    items.length + products.length > 0 &&
      `${items.length + products.length}${sold > 0 ? ' other' : ''} ${items.length + products.length === 1 ? 'product' : 'products'}`,
  ].filter(Boolean);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="makers=" className={`${LINK} inline-flex min-h-11 items-center`}>
        All makers
      </PageLink>
      <div className="mt-1 overflow-hidden rounded-3xl bg-navy text-white lg:grid lg:grid-cols-[1fr_27rem]">
        <div className="border-gold border-t-8 p-6 sm:p-9">
          <p className="flex items-center gap-2 font-bold text-gold-hi">
            <Factory aria-hidden="true" className="h-5 w-5" />
            Equipment maker
          </p>
          <h1 className={`${TITLE} mt-2`}>{name}</h1>
          <p className="mt-2 text-white/85">
            {address || 'We don’t have their address yet.'}
            {founded && ` · Since ${founded}`}
          </p>
          {note && <p className="mt-3 rounded-xl bg-white/10 px-4 py-3">{note}</p>}
          {sells.length > 0 ? (
            <p className="mt-4 text-[1.125rem]">
              <span className="font-bold">{sells.join(' and ')}</span>
              {range && <span className="block">{range}</span>}
            </p>
          ) : (
            makes.length > 0 && <p className="mt-4 text-[1.125rem]">Makes: {makes.join(', ')}</p>
          )}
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
            {place?.street && (
              <a
                href={directions(address)}
                className="flex min-h-12 items-center rounded-full border-2 border-white px-5 font-bold hover:bg-white/10"
              >
                Directions
              </a>
            )}
          </div>
        </div>
        {first?.picture ? (
          <PageLink page={`handcycle=${first.slug}`} className="block bg-white lg:h-full">
            <img
              src={first.picture}
              alt={first.name}
              className="h-56 w-full bg-white object-contain p-4 lg:h-full"
            />
          </PageLink>
        ) : (
          place &&
          isPlaced(place) &&
          cycles.length === 0 && (
            <div className="h-64 bg-tint text-ink lg:h-full lg:min-h-72">
              <Suspense>
                <WikiMap
                  places={places.filter(isPlaced)}
                  labelOf={nameOf}
                  onView={nothing}
                  onPick={nothing}
                  onFail={nothing}
                />
              </Suspense>
            </div>
          )
        )}
      </div>
      {!first?.picture && place && isPlaced(place) && cycles.length === 0 && <MapCredit />}
      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_21rem] lg:items-start">
        <div className="grid min-w-0 gap-12">
          {about.length > 0 && (
            <section>
              <h2 className={HEADING}>About</h2>
              {about.map((words) => (
                <p key={words} className="mt-3 max-w-[44rem] text-[1.0625rem]">
                  {words}
                </p>
              ))}
              {aboutFrom && (
                <p className="mt-2 text-[0.9375rem] text-ink2">
                  From{' '}
                  <a href={aboutFrom} className="underline underline-offset-2">
                    {hostOf(aboutFrom)}
                  </a>
                </p>
              )}
            </section>
          )}
          {handed.length > 0 && (
            <ByType
              title={
                handed.every(({ style }) => style === 'a-atv')
                  ? 'Their off-road machines'
                  : 'Their handcycles'
              }
              cycles={handed}
            />
          )}
          {trikes.length > 0 && (
            <section>
              <h2 className={HEADING}>Their trikes, pedaled by foot</h2>
              <Lineup handcycles={trikes} />
            </section>
          )}
          {items.length > 0 && (
            <section>
              <h2 className={HEADING}>
                {cycles.length > 0 ? 'Their other equipment' : 'What they make'}
              </h2>
              <ItemCards items={items} />
            </section>
          )}
          {products.length > 0 && (
            <Products
              title={
                cycles.length > 0 || items.length > 0 ? 'What else they sell' : 'What they sell'
              }
              products={products}
            />
          )}
          {videos.length > 0 && (
            <section>
              <h2 className={HEADING}>Videos</h2>
              <Videos videos={videos} />
            </section>
          )}
          {photos.length > 0 && (
            <section>
              <h2 className={HEADING}>Photos</h2>
              <Photos photos={photos} add={photosIn(suggestForMaker(maker.name))} />
            </section>
          )}
        </div>
        <aside className="grid gap-4">
          <ContactCard address={address} website={website} {...contact} />
          <FillIn href={suggestForMaker(maker.name)} />
        </aside>
      </div>
      {(cycles.length > 0 || riding.length > 0) && (
        <Where
          title={`Where to try ${maker.name} equipment`}
          riding={riding}
          makers={[maker]}
          own
        />
      )}
      <Join />
    </main>
  );
}
