import { ChevronDown } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { CompareToggle } from './compare-toggle';
import { TagNote } from './facts';
import {
  type EquipmentType,
  type Guide,
  type Item,
  inUse,
  type Picture,
  priceText,
  typeSlug,
} from './guides';
import { QuadFriendly } from './icons';
import { isWebAddress } from './rich-text';
import { LINK, PageLink } from './shell';
import { SPORTS, type SportId } from './sports';

const QUAD = {
  yes: 'Quad friendly',
  'with adaptations': 'Quad friendly with adaptations',
  'with help': 'Quad friendly with help',
  no: null,
  unclear: null,
} as const;

/** Whether it suits quadriplegics: only where that is known. */
/** What most people want to know first about a piece of equipment, after its price (2026-12-23). */
export const KEY_FACTS = ['Weight', 'Length', 'Width', 'Height', 'Folds'] as const;

/** Its weight and size, and whether it folds, under its price; nothing when neither is known. */
export function KeyFacts({ specs }: { specs: Readonly<Record<string, string>> | undefined }) {
  const known = KEY_FACTS.flatMap((what) => (specs?.[what] ? [[what, specs[what]] as const] : []));
  if (known.length === 0) return null;
  return (
    <dl className={`mt-4 grid gap-2 ${known.length > 1 ? 'grid-cols-2' : 'max-w-60'}`}>
      {known.map(([what, value]) => (
        <div key={what} className="rounded-xl bg-tint px-3.5 py-2.5 last:odd:col-span-2">
          <dt className="text-[0.9375rem] text-ink2">{what}</dt>
          <dd className="font-bold [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function QuadTag({
  quad,
  explain,
}: {
  quad: EquipmentType['quad'] | boolean | undefined;
  /** On a page about one thing: what the tag means, under it. */
  explain?: boolean;
}) {
  const words = quad === true ? QUAD.yes : quad ? QUAD[quad.ok] : null;
  return words ? (
    <>
      <span className="flex items-center gap-1.5">
        <QuadFriendly className="h-4.5 w-4.5 text-emphasis" />
        {words}
      </span>
      {explain && <TagNote quad />}
    </>
  ) : null;
}

/** Its picture, or the sport's sign where there is none. */
export function Shown({
  picture,
  sport,
  className,
  cover,
}: {
  picture: Picture | undefined;
  sport: SportId;
  className: string;
  /** Fills its place whatever it shows. */
  cover?: boolean;
}) {
  const Icon = SPORTS.find(({ id }) => id === sport)?.icon ?? SPORTS[0].icon;
  return picture ? (
    <img
      src={picture.src}
      alt={picture.alt ?? ''}
      loading="lazy"
      className={`${className} ${(cover ?? picture.fills) ? 'bg-tint object-[50%_30%] object-cover' : 'bg-white object-contain p-2'}`}
    />
  ) : (
    <span className={`${className} grid place-items-center bg-tint text-ink2`}>
      <Icon aria-hidden="true" className="h-14 w-14" />
    </span>
  );
}

const CARD =
  'flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis';

/** The types side by side, as in the handcycle guide. */
export function TypeCards({ types, sport }: { types: readonly EquipmentType[]; sport: SportId }) {
  return (
    <ul className={`mt-5 grid gap-3 ${types.length > 1 ? 'sm:grid-cols-2 lg:grid-cols-3' : ''}`}>
      {types.map(({ id, name, about, good, mind, price, quad, picture }) => (
        <li key={id}>
          <PageLink page={`equipment=${typeSlug(sport, id)}`} className={CARD}>
            <Shown picture={inUse(sport, id) ?? picture} sport={sport} className="h-48 w-full" />
            <span className="flex grow flex-col border-line border-t p-4 sm:p-5">
              <span className="font-bold text-[1.1875rem] text-emphasis leading-snug underline underline-offset-4">
                {name}
              </span>
              {price && <span className="mt-1 font-bold text-[1.125rem]">{priceText(price)}</span>}
              <span className="mt-1.5">{about}</span>
              <span className="mt-3 font-bold">Good for</span>
              <span className="text-ink2">{good}</span>
              <span className="mt-1.5 font-bold">Keep in mind</span>
              <span className="text-ink2">{mind}</span>
              <span className="mt-auto pt-4 empty:hidden">
                <QuadTag quad={quad} />
              </span>
            </span>
          </PageLink>
        </li>
      ))}
    </ul>
  );
}

/** The sport's other types, small: a picture, a name and a price. */
export function OtherTypes({ guide, except }: { guide: Guide; except: string }) {
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {guide.types
        .filter(({ id }) => id !== except)
        .map(({ id, name, price, picture }) => (
          <li key={id}>
            <PageLink
              page={`equipment=${typeSlug(guide.id, id)}`}
              className="flex h-full items-center overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
            >
              <Shown
                picture={inUse(guide.id, id) ?? picture}
                sport={guide.id}
                className="h-24 w-28 shrink-0"
              />
              <span className="px-4 py-3">
                <span className="block font-bold text-emphasis leading-snug underline underline-offset-4">
                  {name}
                </span>
                {price && <span className="mt-1 block">{priceText(price)}</span>}
              </span>
            </PageLink>
          </li>
        ))}
    </ul>
  );
}

/** The types, under what they are for where a sport has several kinds. */
export function Types({ guide }: { guide: Guide }) {
  const { types } = guide;
  const groups = (guide.groups ?? []).filter(({ id }) => types.some(({ group }) => group === id));
  const isAlone = (group: { id: string } | undefined) =>
    types.filter((type) => type.group === group?.id).length === 1;
  // groups of one type stand side by side, the others each have the width of the page
  const rows: (typeof groups)[] = [];
  for (const group of groups) {
    const last = rows.at(-1);
    if (last && isAlone(group) && isAlone(last[0])) last.push(group);
    else rows.push([group]);
  }
  const others = types.filter(({ group }) => !groups.some(({ id }) => id === group));
  return (
    <>
      {rows.map((row) => (
        <div
          key={row[0]?.id}
          className={`mt-8 grid gap-x-3 gap-y-8 first:mt-5 ${isAlone(row[0]) ? 'sm:grid-cols-2 lg:grid-cols-3' : ''}`}
        >
          {row.map(({ id, name, about }) => (
            <section key={id} className="flex flex-col">
              {groups.length > 1 && (
                <>
                  <h3 className="font-bold font-display text-[1.375rem] leading-snug">{name}</h3>
                  {about && <p className="mt-1 max-w-[42rem]">{about}</p>}
                </>
              )}
              <TypeCards types={types.filter(({ group }) => group === id)} sport={guide.id} />
            </section>
          ))}
        </div>
      ))}
      {others.length > 0 && <TypeCards types={others} sport={guide.id} />}
    </>
  );
}

/** A few more than this are shown at once. */
const FEW = 6;

/** Products, small. */
export function ItemCards({ items }: { items: readonly Item[] }) {
  const [all, setAll] = useState(false);
  // What has a picture and a price first.
  const ordered = items.toSorted(
    (a, b) =>
      Number(a.gone ?? false) - Number(b.gone ?? false) ||
      Number(Boolean(b.pictures)) - Number(Boolean(a.pictures)) ||
      Number(Boolean(b.price)) - Number(Boolean(a.price)),
  );
  return (
    <>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ordered
          .slice(0, all ? undefined : FEW)
          .map(({ slug, name, price, about, quad, pictures, sport, gone }) => (
            <li key={slug} className="relative">
              <CompareToggle id={`item=${slug}`} name={name} />
              <PageLink page={`item=${slug}`} className={CARD}>
                <Shown picture={pictures?.[0]} sport={sport} className="h-40 w-full" />
                <span className="flex grow flex-col border-line border-t p-4">
                  <span className="font-bold text-[1.0625rem] text-emphasis leading-snug underline underline-offset-4">
                    {name}
                  </span>
                  {gone ? (
                    <span className="mt-1 font-bold">No longer made</span>
                  ) : (
                    price && <span className="mt-1 font-bold">{price}</span>
                  )}
                  {about && <span className="mt-1 text-ink2">{about}</span>}
                  <span className="mt-auto pt-3 empty:hidden">
                    <QuadTag quad={quad} />
                  </span>
                </span>
              </PageLink>
            </li>
          ))}
      </ul>
      {!all && ordered.length > FEW && (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${LINK} mt-4 block min-h-11`}
        >
          Show all {ordered.length} models
        </button>
      )}
    </>
  );
}

/** What is not on the page until it is asked for, so that the page stays short. */
export function More({
  heading,
  about,
  children,
}: {
  heading: string;
  about?: string;
  children: ReactNode;
}) {
  return (
    <details className="group border-line border-b last:border-b-0">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-bold text-[1.0625rem] [&::-webkit-details-marker]:hidden">
        {about ? (
          <span>
            <span className="block text-[1.1875rem] text-emphasis leading-snug">{heading}</span>
            <span className="mt-0.5 block font-normal">{about}</span>
          </span>
        ) : (
          heading
        )}
        <ChevronDown
          aria-hidden="true"
          className="h-5 w-5 shrink-0 text-emphasis group-open:rotate-180"
        />
      </summary>
      <div className="pb-5">{children}</div>
    </details>
  );
}

interface Reference {
  title: string;
  /** It was read, and its page has since closed. */
  gone?: boolean;
  by?: string;
  url: string;
  about?: string;
}

export function References({ links }: { links: readonly Reference[] }) {
  return (
    <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
      {links
        .filter(({ url }) => isWebAddress(url))
        .map(({ title, by, url, about, gone }) => (
          <li key={url} className="min-w-0 [overflow-wrap:anywhere]">
            {gone ? (
              <span className="font-bold">{title}</span>
            ) : (
              <a href={url} className={LINK}>
                {title}
              </a>
            )}
            {by && <span className="block text-ink2">{by}</span>}
            {about && <span className="block">{about}</span>}
          </li>
        ))}
    </ul>
  );
}
