import { ArrowRight } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import makerPhotos from './data/maker-photos.json';
import { HandcycleCards, Picture, ProsAndCons, StyleCards, Tags } from './handcycle-cards';
import {
  HANDCYCLES,
  type Handcycle,
  handcycleOf,
  ofStyle,
  priceRange,
  type Style,
  styleOf,
} from './handcycles';
import { WikiMap } from './lazy-map';
import { onOldWiki } from './old-wiki';
import { detailsOf, type Equipment } from './organization-pages';
import {
  byOrganization,
  isPlaced,
  makerOf,
  ORGANIZATIONS,
  type Organization,
  type Place,
  pageOf,
  townOf,
} from './organizations';
import { type Photo, Photos } from './photos';
import { directions } from './place-facts';
import { Join, Lessons, Paying } from './sections';
import { HEADING, LINK, PageLink, SUGGEST, WIDTH } from './shell';
import { useVisit } from './visit';

const TITLE =
  'font-bold font-display text-[2.125rem] leading-[1.1] [overflow-wrap:anywhere] sm:text-[2.625rem]';
const nameOf = ({ organization }: Place) => organization.name;
const nothing = () => undefined;
const PHOTOS: Readonly<Record<string, readonly Photo[]>> = makerPhotos;

/** Where an organization that has one of these takes people cycling. */
function having(is: (item: Equipment) => boolean): Place[] {
  return ORGANIZATIONS.filter((one) => detailsOf(one).equipment?.some(is)).flatMap(({ places }) => {
    const cycling = places.filter(({ sports }) => sports.includes('cycling'));
    return cycling.length > 0 ? cycling : places;
  });
}

interface WhereProps {
  title: string;
  /** Who has one to ride. */
  riding: readonly Place[];
  makers: readonly Organization[];
  /** The form's address, for one model. */
  add?: string;
}

/** Who has one and who makes it, on a map and listed, with a way to be added. */
function Where({ title, riding, makers, add = SUGGEST }: WhereProps) {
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
          <h3 className="font-bold text-[1.125rem]">Known to have one</h3>
          {riding.length === 0 ? (
            <p className="mt-1">We don’t know of anybody yet.</p>
          ) : (
            <Named groups={byOrganization(riding)} />
          )}
          {makers.length > 0 && (
            <>
              <h3 className="mt-5 font-bold text-[1.125rem]">
                {makers.length === 1 ? 'Made by' : 'Makers'}
              </h3>
              <Named groups={makers.map((maker) => [maker, maker.places])} />
            </>
          )}
        </div>
      </div>
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        Have one that people can ride, or do you make one?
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

function Named({ groups }: { groups: readonly [Organization, readonly Place[]][] }) {
  return (
    <ul className="mt-1.5 grid gap-2.5">
      {groups.map(([organization, places]) => {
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
    </ul>
  );
}

const makersOf = (cycles: readonly Handcycle[]): Organization[] =>
  [...new Set(cycles.map(({ maker }) => maker))].flatMap((slug) => makerOf(slug) ?? []);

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
      <PageLink page="handcycles=" className={`${LINK} inline-flex min-h-11 items-center`}>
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
        <img
          src={picture}
          alt={shows}
          className="h-60 w-full border-line border-t bg-white object-contain p-4 lg:h-full lg:border-t-0 lg:border-l"
        />
      </div>
      <Where title="Where to find one" riding={riding} makers={makers} />
      <section id="models" className="mt-14 sm:mt-16">
        <h2 className={HEADING}>{cycles.length === 1 ? 'The model' : `${cycles.length} models`}</h2>
        <HandcycleCards handcycles={cycles} />
      </section>
      <section className="mt-14 sm:mt-16">
        <h2 className={HEADING}>Other types</h2>
        <StyleCards except={id} />
      </section>
      <Lessons />
      <Paying />
      <Join />
    </main>
  );
}

/** The form's own names for these, which differ from the addresses here. */
const formName = (slug: string) => slug.replace(/^quadrix-/, 'quadrix-quadrix-');

const E_ASSIST = { yes: 'Yes', option: 'Optional', no: 'No', motor: 'Motor only, no crank' };

/** One model: what it is, what it costs, who makes it and where to ride one. */
export function HandcyclePage({ handcycle }: { handcycle: Handcycle }) {
  const { slug, name, about, price, checked, eAssist, quad, suspension, link, specs } = handcycle;
  const style = styleOf(handcycle.style);
  const maker = makerOf(handcycle.maker);
  const { riding, makers } = useMemo(
    () => ({ riding: having(({ cycle }) => cycle === slug), makers: makersOf([handcycle]) }),
    [slug, handcycle],
  );
  const others = ofStyle(style.id).filter((one) => one !== handcycle);
  const facts: [string, string][] = [
    ...(eAssist ? [['E-assist', E_ASSIST[eAssist]] as [string, string]] : []),
    ...(quad ? [['Quad controls or grips', 'Yes'] as [string, string]] : []),
    ...(suspension ? [['Suspension', 'Yes'] as [string, string]] : []),
    ...Object.entries(specs ?? {}),
  ];
  const update = `${SUGGEST}?handcycle=${formName(slug)}`;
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
              {checked && <span className="block text-ink2">Checked in {checked}</span>}
            </p>
          )}
          <div className="mt-3">
            <Tags handcycle={handcycle} />
          </div>
          {about && <p className="mt-4">{about}</p>}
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
              Correct or add something
            </a>
          </div>
        </div>
      </div>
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
        </section>
      )}
      <Where title="Where to find one" riding={riding} makers={makers} add={update} />
      {others.length > 0 && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>Others of this type</h2>
          <HandcycleCards handcycles={others.slice(0, 6)} />
          {others.length > 6 && (
            <PageLink
              page={`handcycles=${style.id}`}
              part="#models"
              className={`${LINK} mt-4 inline-flex min-h-11 items-center`}
            >
              See all {others.length + 1}
            </PageLink>
          )}
        </section>
      )}
      <Lessons />
      <Paying />
      <Join />
    </main>
  );
}

/** Sold in the United States under its own name, and made by the other. */
const SELLS: Readonly<Record<string, string>> = { 'carbonbike-usa': 'carbonbike' };

/** Who makes something: where they are, and their handcycles. */
export function MakerPage({ maker }: { maker: Organization }) {
  const { name, slug, website, makes = [], places } = maker;
  const cycles = HANDCYCLES.filter((one) => one.maker === (SELLS[slug] ?? slug));
  const riding = useMemo(() => {
    const made = new Set(cycles.map((one) => one.slug));
    return having(({ cycle, name: item }) => (cycle ? made.has(cycle) : item === name));
  }, [cycles, name]);
  const [place] = places;
  const photos = PHOTOS[slug];
  const town = place ? townOf(place) : '';
  const address = [place?.street, town].filter(Boolean).join(', ');
  const [first] = cycles.filter(({ picture }) => picture);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="makers=" className={`${LINK} inline-flex min-h-11 items-center`}>
        All makers
      </PageLink>
      <div className="mt-1 overflow-hidden rounded-3xl bg-navy text-white lg:grid lg:grid-cols-[1fr_27rem]">
        <div className="p-6 sm:p-9">
          <h1 className={TITLE}>{name}</h1>
          <p className="mt-2 text-white/85">{address || 'We don’t have their address yet.'}</p>
          {makes.length > 0 && <p className="mt-4 text-[1.125rem]">Makes: {makes.join(', ')}</p>}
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
          <img
            src={onOldWiki(first.picture)}
            alt={first.name}
            className="h-56 w-full bg-white object-contain p-4 lg:h-full"
          />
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
      {cycles.length > 0 && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>Their handcycles</h2>
          <HandcycleCards handcycles={cycles} />
        </section>
      )}
      {photos && (
        <section className="mt-14 sm:mt-16">
          <h2 className={HEADING}>Photos</h2>
          <div className="max-w-[52rem]">
            <Photos photos={photos} />
          </div>
        </section>
      )}
      {(cycles.length > 0 || riding.length > 0) && (
        <Where title="Where to find one" riding={riding} makers={[maker]} />
      )}
      <Join />
    </main>
  );
}
