import { Shown } from './guide-cards';
import { type Example, priceText } from './guides';
import { ITEMS } from './items';
import { Credit } from './rich-text';
import { PageLink } from './shell';
import type { SportId } from './sports';

/** Products of a type that has no models here, small. One with a page under another sport leads there. */
export function Examples({ examples, sport }: { examples: readonly Example[]; sport: SportId }) {
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {examples.map(({ name, maker, url, price, item, picture }) => {
        const shown = picture ?? ITEMS.find(({ slug }) => slug === item)?.pictures?.[0];
        const row = 'flex min-h-24 items-stretch';
        const inside = (
          <>
            <Shown picture={shown} sport={sport} className="h-auto w-28 shrink-0" />
            <span className="self-center px-4 py-3">
              <span
                className={`block font-bold leading-snug ${item || url ? 'text-emphasis underline underline-offset-4' : ''}`}
              >
                {name}
              </span>
              {maker && !name.includes(maker) && <span className="block text-ink2">{maker}</span>}
              {price ? <span className="mt-1 block">{priceText({ from: price })}</span> : null}
            </span>
          </>
        );
        return (
          <li key={name} className="overflow-hidden rounded-2xl border border-line bg-paper">
            {item ? (
              <PageLink page={`item=${item}`} className={row}>
                {inside}
              </PageLink>
            ) : url ? (
              <a href={url} className={row}>
                {inside}
              </a>
            ) : (
              <span className={row}>{inside}</span>
            )}
            {picture?.from && (
              <p className="border-line border-t px-4 py-2 text-[0.875rem] text-ink2">
                <Credit from={picture.from} page={picture.page} />
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
