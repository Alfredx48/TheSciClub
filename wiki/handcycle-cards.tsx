import { Check, Minus, TrendingDown, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { CompareToggle } from './compare-toggle';
import { TagNote } from './facts';
import { inUse } from './guides';
import {
  type Handcycle,
  ofStyle,
  priceRange,
  STYLES,
  type Style,
  type StyleId,
  styleOf,
} from './handcycles';
import { Handcycle as HandcycleIcon, QuadFriendly } from './icons';
import { LINK, PageLink } from './shell';

const models = (n: number) => (n === 1 ? '1 model' : `${n} models`);

/** The types of handcycle, small: a picture, a name, and what they cost. */
export function StyleCards({ except }: { except?: StyleId }) {
  return (
    <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3">
      {STYLES.filter(({ id }) => id !== except).map(({ id, name, picture, shows }) => {
        const cycles = ofStyle(id);
        const range = priceRange(cycles);
        return (
          <li key={id}>
            <PageLink
              page={`handcycles=${id}`}
              className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
            >
              <StylePicture
                id={id}
                picture={picture}
                shows={shows}
                className="h-28 w-full sm:h-40"
              />
              <span className="flex grow flex-col border-line border-t p-3 sm:p-4">
                <span className="font-bold leading-snug sm:text-[1.125rem]">{name}</span>
                <span className="mt-auto pt-1.5">{range}</span>
                <span className="text-ink2">{models(cycles.length)}</span>
              </span>
            </PageLink>
          </li>
        );
      })}
    </ul>
  );
}

const assisted = ({ eAssist }: Handcycle) => eAssist === 'yes' || eAssist === 'option';

/** A type's picture: somebody riding one, or else a model of it. */
export function StylePicture({
  id,
  picture,
  shows,
  className,
}: Pick<Style, 'id' | 'picture' | 'shows'> & { className: string }) {
  const riding = inUse('cycling', id);
  return (
    <img
      src={riding ? riding.src : picture}
      alt={riding ? (riding.alt ?? '') : shows}
      loading="lazy"
      className={`${className} ${riding ? 'bg-tint object-cover' : 'bg-white object-contain p-3'}`}
    />
  );
}

/** The types side by side: what each is good for, what to keep in mind, and what it costs. */
export function StyleGuide() {
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {STYLES.map(({ id, name, about, good, mind, picture, shows }) => {
        const cycles = ofStyle(id);
        const withAssist = cycles.filter(assisted).length;
        const quad = cycles.filter((one) => one.quad).length;
        return (
          <li key={id}>
            <PageLink
              page={`handcycles=${id}`}
              className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
            >
              <StylePicture id={id} picture={picture} shows={shows} className="h-48 w-full" />
              <span className="flex grow flex-col border-line border-t p-4 sm:p-5">
                <span className="font-bold text-[1.1875rem] text-emphasis leading-snug underline underline-offset-4">
                  {name}
                </span>
                <span className="mt-1 font-bold text-[1.125rem]">{priceRange(cycles)}</span>
                <span className="mt-1.5">{about}</span>
                <span className="mt-3 font-bold">Good for</span>
                <span className="text-ink2">{good}</span>
                <span className="mt-1.5 font-bold">Keep in mind</span>
                <span className="text-ink2">{mind}</span>
                <span className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-4">
                  <span>{models(cycles.length)}</span>
                  {withAssist > 0 && (
                    <span className="flex items-center gap-1.5">
                      <Zap aria-hidden="true" className="h-4.5 w-4.5" />
                      {withAssist} with e-assist
                    </span>
                  )}
                  {quad > 0 && (
                    <span className="flex items-center gap-1.5">
                      <QuadFriendly className="h-4.5 w-4.5" />
                      {quad} quad friendly
                    </span>
                  )}
                </span>
              </span>
            </PageLink>
          </li>
        );
      })}
    </ul>
  );
}

function Points({
  title,
  sign,
  points,
}: {
  title: string;
  sign: ReactNode;
  points: readonly string[];
}) {
  return (
    <div>
      <h3 className="font-bold">{title}</h3>
      <ul className="mt-1.5 grid gap-1.5">
        {points.map((point) => (
          <li key={point} className="flex gap-2.5">
            {sign}
            {point}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What is good about a type, and what is not. */
export function ProsAndCons({
  style: { pros, cons },
}: {
  style: { pros: readonly string[]; cons: readonly string[] };
}) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Points
        title="Pros"
        points={pros}
        sign={<Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emphasis" />}
      />
      <Points
        title="Keep in mind"
        points={cons}
        sign={<Minus aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-ink2" />}
      />
    </div>
  );
}

const ASSIST = {
  yes: 'E-assist',
  option: 'E-assist option',
  motor: 'Runs on its motor, no crank',
  gravity: 'No motor, downhill only',
  no: null,
};

/** Whether a motor helps, and whether it suits quadriplegics: only where that is known. */
export function Tags({
  handcycle: { eAssist = 'no', quad },
  explain,
}: {
  handcycle: Handcycle;
  /** On a handcycle's own page: what the tags mean, under them. */
  explain?: boolean;
}) {
  const assist = ASSIST[eAssist];
  if (!assist && !quad) return null;
  return (
    <>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {assist && (
          <li className="flex items-center gap-1.5">
            {eAssist === 'gravity' ? (
              <TrendingDown aria-hidden="true" className="h-4.5 w-4.5 text-emphasis" />
            ) : (
              <Zap aria-hidden="true" className="h-4.5 w-4.5 text-emphasis" />
            )}
            {assist}
          </li>
        )}
        {quad && (
          <li className="flex items-center gap-1.5">
            <QuadFriendly className="h-4.5 w-4.5 text-emphasis" />
            Quad friendly
          </li>
        )}
      </ul>
      {explain && <TagNote quad={!!quad} assist={eAssist === 'yes' || eAssist === 'option'} />}
    </>
  );
}

/** What the tags on these handcycles mean: only for the tags that some of them have. */
export function TagNoteFor({ handcycles }: { handcycles: readonly Handcycle[] }) {
  return (
    <TagNote
      quad={handcycles.some(({ quad }) => quad)}
      assist={handcycles.some(({ eAssist }) => eAssist === 'yes' || eAssist === 'option')}
    />
  );
}

/** Its photo, or the sport's icon where there is none. */
export function Picture({ handcycle, className }: { handcycle: Handcycle; className: string }) {
  return handcycle.picture ? (
    <img
      src={handcycle.picture}
      alt=""
      loading="lazy"
      className={`${className} bg-white object-contain p-2`}
    />
  ) : (
    <span className={`${className} grid place-items-center bg-tint text-ink2`}>
      <HandcycleIcon aria-hidden="true" className="h-12 w-12" />
    </span>
  );
}

/** The cheapest first and those without a price in dollars last. */
const byPrice = (handcycles: readonly Handcycle[]) =>
  handcycles.toSorted(
    (a, b) => (a.usd ?? Number.POSITIVE_INFINITY) - (b.usd ?? Number.POSITIVE_INFINITY) || 0,
  );

/** Named for each model on its maker's page, where they are known. */
const FACTS = ['Weight', 'Range', 'Top speed'];

/** A maker's own models, larger: what each costs, what it is for and how far it goes. */
export function Lineup({ handcycles }: { handcycles: readonly Handcycle[] }) {
  return (
    <ul className="mt-5 grid gap-4 lg:grid-cols-2">
      {[
        ...byPrice(handcycles.filter(({ gone }) => !gone)),
        ...handcycles.filter(({ gone }) => gone),
      ].map((handcycle) => {
        const { slug, name, price, style, gone, note, specs = {} } = handcycle;
        const facts = FACTS.filter((fact) => specs[fact]);
        return (
          <li
            key={slug}
            className="relative flex flex-col overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
          >
            <Picture handcycle={handcycle} className="h-44 w-full sm:h-64" />
            <CompareToggle id={`handcycle=${slug}`} name={name} />
            <div className="grid grow content-start gap-2.5 border-line border-t p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="font-bold font-display text-[1.375rem] leading-tight">
                  <PageLink
                    page={`handcycle=${slug}`}
                    className="text-emphasis underline underline-offset-4 after:absolute after:inset-0 hover:decoration-2"
                  >
                    {name}
                  </PageLink>
                </h3>
                <p className="font-bold text-[1.25rem]">{price ?? 'Ask for a quote'}</p>
              </div>
              <p className="text-ink2">{styleOf(style).name}</p>
              {gone && note && <p>{note}</p>}
              <Tags handcycle={handcycle} />
              {facts.length > 0 && (
                <dl className="grid gap-1 border-line border-t pt-2.5">
                  {facts.map((fact) => (
                    <div key={fact} className="grid grid-cols-[6rem_1fr] gap-3">
                      <dt className="text-ink2">{fact}</dt>
                      <dd>{specs[fact]}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Models, small. */
export function HandcycleCards({ handcycles }: { handcycles: readonly Handcycle[] }) {
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {byPrice(handcycles).map((handcycle) => (
        <li
          key={handcycle.slug}
          className="relative flex overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis sm:flex-col"
        >
          <Picture handcycle={handcycle} className="w-32 shrink-0 self-stretch sm:h-44 sm:w-full" />
          <CompareToggle id={`handcycle=${handcycle.slug}`} name={handcycle.name} small />
          <div className="grid min-w-0 grow content-start gap-1 border-line border-l p-3.5 sm:border-t sm:border-l-0 sm:p-4">
            <h3 className="font-bold text-[1.0625rem] leading-snug">
              {/* The whole card is the link. */}
              <PageLink
                page={`handcycle=${handcycle.slug}`}
                className={`${LINK} after:absolute after:inset-0`}
              >
                {handcycle.name}
              </PageLink>
            </h3>
            {handcycle.price && <p>{handcycle.price}</p>}
            <Tags handcycle={handcycle} />
          </div>
        </li>
      ))}
    </ul>
  );
}
