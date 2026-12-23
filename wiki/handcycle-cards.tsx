import { Check, Minus, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  type Handcycle,
  ofStyle,
  priceRange,
  STYLES,
  type Style,
  type StyleId,
} from './handcycles';
import { Handcycle as HandcycleIcon, QuadFriendly } from './icons';
import { onOldWiki } from './old-wiki';
import { LINK, PageLink } from './shell';

const models = (n: number) => (n === 1 ? '1 model' : `${n} models`);

/** The types of handcycle, small: a picture, a name, and what they cost. */
export function StyleCards({ except }: { except?: StyleId }) {
  return (
    <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3">
      {STYLES.filter(({ id }) => id !== except).map(({ id, name, picture }) => {
        const cycles = ofStyle(id);
        const range = priceRange(cycles);
        return (
          <li key={id}>
            <PageLink
              page={`handcycles=${id}`}
              className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
            >
              <img
                src={picture}
                alt=""
                width={320}
                height={240}
                loading="lazy"
                className="h-28 w-full bg-white object-contain p-2 sm:h-40"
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
export function ProsAndCons({ style: { pros, cons } }: { style: Style }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Points
        title="Pros"
        points={pros}
        sign={<Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emphasis" />}
      />
      <Points
        title="Cons"
        points={cons}
        sign={<Minus aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-ink2" />}
      />
    </div>
  );
}

const ASSIST = { yes: 'E-assist', option: 'E-assist option', motor: 'Motor, no crank', no: null };

/** Whether a motor helps, and whether it suits quadriplegics: only where that is known. */
export function Tags({ handcycle: { eAssist = 'no', quad } }: { handcycle: Handcycle }) {
  const assist = ASSIST[eAssist];
  if (!assist && !quad) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {assist && (
        <li className="flex items-center gap-1.5">
          <Zap aria-hidden="true" className="h-4.5 w-4.5 text-emphasis" />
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
  );
}

/** Its photo, or the sport's icon where there is none. */
export function Picture({ handcycle, className }: { handcycle: Handcycle; className: string }) {
  return handcycle.picture ? (
    <img
      src={onOldWiki(handcycle.picture)}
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

/** Models, the cheapest first and those without a price in dollars last. */
export function HandcycleCards({ handcycles }: { handcycles: readonly Handcycle[] }) {
  const sorted = handcycles.toSorted(
    (a, b) => (a.usd ?? Number.POSITIVE_INFINITY) - (b.usd ?? Number.POSITIVE_INFINITY) || 0,
  );
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {sorted.map((handcycle) => (
        <li
          key={handcycle.slug}
          className="relative flex overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis sm:flex-col"
        >
          <Picture handcycle={handcycle} className="w-32 shrink-0 self-stretch sm:h-44 sm:w-full" />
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
