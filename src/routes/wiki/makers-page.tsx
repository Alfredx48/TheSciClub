import { ArrowUp, Factory } from 'lucide-react';
import { useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import {
  categoriesByGroup,
  type EquipmentMaker,
  groupSlug,
  makerPath,
  sortEquipment,
  useCanEditEquipment,
  useEquipmentIndex,
  useEquipmentMakers,
} from '@/lib/equipment';
import { usePhotoUrls } from '@/lib/photos';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';

/**
 * Every manufacturer in the wiki, across every kind of equipment (the owner,
 * 2026-12-17: makers are the wiki's own, not organizations). Three a row,
 * each with a picture of one of its products, its name and its country.
 * Sorted by name, country or how many products it has, and grouped, if
 * asked, by the kind of equipment it mostly makes. Both are in the address,
 * so Back from a maker returns to the same list. A maker with nothing members
 * can see is left out, except for editors.
 */

type MakerSort = 'name' | 'country' | 'products';

const SORTS: Record<MakerSort, string> = {
  name: 'Name, A to Z',
  country: 'Country',
  products: 'Most products',
};

type MakerGrouping = 'none' | 'type';

const GROUPINGS: Record<MakerGrouping, string> = {
  none: 'Nothing',
  type: 'Equipment type',
};

/** A section's anchor on the page, from its kind of equipment. */
function sectionId(group: string | null): string {
  return `makers-${group ? groupSlug(group) : 'none'}`;
}

interface Row {
  maker: EquipmentMaker;
  count: number;
  /** The kind of equipment it has most of in the wiki: Handcycles, Archery… */
  primary: string | null;
  cover: string | null;
}

export default function EquipmentMakersPage() {
  const makers = useEquipmentMakers();
  const index = useEquipmentIndex();
  const canEdit = useCanEditEquipment();
  const [params, setParams] = useSearchParams();
  const top = useRef<HTMLDivElement>(null);

  const categories = index.value?.categories ?? [];
  const groupOf = new Map(categories.map((c) => [c.id, c.groupName]));
  const groupOrder = categoriesByGroup(categories).map(([group]) => group);
  const rows: Row[] = (makers.value ?? [])
    .map((maker) => {
      const products = (index.value?.products ?? []).filter(
        (p) => p.manufacturer === maker.name && (canEdit || !p.hidden),
      );
      const counts = groupOrder.map(
        (group) =>
          [group, products.filter((p) => groupOf.get(p.categoryId) === group).length] as const,
      );
      // The most; a tie goes to the kind the wiki lists first.
      const primary = counts.reduce<readonly [string, number] | null>(
        (best, next) => (next[1] > 0 && (!best || next[1] > best[1]) ? next : best),
        null,
      );
      const inPrimary = products.filter((p) => groupOf.get(p.categoryId) === primary?.[0]);
      const cover =
        sortEquipment([...inPrimary, ...products], 'model').find((p) => p.photoPath && !p.hidden)
          ?.photoPath ?? null;
      return { maker, count: products.length, primary: primary?.[0] ?? null, cover };
    })
    .filter((row) => row.count > 0 || canEdit);
  // Its logo where there is one (20261217180000), already a small square;
  // else, or while the logo's address is fetched, a product's picture.
  const logos = usePhotoUrls(
    rows.map((row) => row.maker.logoPath),
    'full',
  );
  const pictures = usePhotoUrls(
    rows.map((row) => row.cover),
    'thumb',
  );

  const askedSort = params.get('sort');
  const sortBy: MakerSort = askedSort && askedSort in SORTS ? (askedSort as MakerSort) : 'name';
  const grouping: MakerGrouping = params.get('group') === 'type' ? 'type' : 'none';
  const setParam = (key: string, next: string | null) => {
    const copy = new URLSearchParams(params);
    if (next === null) copy.delete(key);
    else copy.set(key, next);
    // Replace: a sort is not a place to go back to.
    setParams(copy, { replace: true });
  };

  if ((makers.loading && !makers.value) || (index.loading && !index.value)) {
    return (
      <div className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto w-full max-w-[720px]">
          <LoadingCards label="Loading the manufacturers…" count={3} height={160} />
        </div>
      </div>
    );
  }
  if (makers.error || index.error) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[0.875rem] text-ink2">{makers.error ?? index.error}</p>
        <Link
          to="/chat?segment=wiki"
          className="mt-4 inline-block font-bold font-head text-[0.9375rem] text-emphasis"
        >
          Back to the wiki
        </Link>
      </div>
    );
  }

  const byName = (a: Row, b: Row) =>
    a.maker.name.localeCompare(b.maker.name, undefined, { sensitivity: 'base' });
  const sorted = [...rows].sort((a, b) => {
    if (sortBy === 'products') return b.count - a.count || byName(a, b);
    if (sortBy === 'country') {
      // Not known yet goes last, not first.
      if (!a.maker.country !== !b.maker.country) return a.maker.country ? -1 : 1;
      return a.maker.country.localeCompare(b.maker.country) || byName(a, b);
    }
    return byName(a, b);
  });
  const sections: [string | null, Row[]][] =
    grouping === 'type'
      ? [...groupOrder, null]
          .map((group): [string | null, Row[]] => [
            group,
            sorted.filter((row) => row.primary === group),
          ])
          .filter(([, list]) => list.length > 0)
      : [[null, sorted]];

  const select =
    'min-h-[36px] rounded-[10px] border-[1.6px] border-line bg-paper px-2 text-[0.8125rem] text-ink outline-none focus:border-emphasis';

  return (
    <div className="flex-1 overflow-y-auto">
      <div ref={top} className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-6 md:px-6">
        <WikiBreadcrumbs trail={[]} />
        <h1 className="mt-0.5 font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          Manufacturers
        </h1>
        <p className="mt-1.5 text-[0.8125rem] text-grey">
          {rows.length} {rows.length === 1 ? 'manufacturer' : 'manufacturers'}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className="flex items-center gap-2 py-1.5 text-[0.8125rem] text-ink2">
            <span className="font-semibold">Sort</span>
            <select
              value={sortBy}
              onChange={(e) => {
                setParam('sort', e.target.value === 'name' ? null : e.target.value);
              }}
              className={select}
            >
              {(Object.keys(SORTS) as MakerSort[]).map((key) => (
                <option key={key} value={key}>
                  {SORTS[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 py-1.5 text-[0.8125rem] text-ink2">
            <span className="font-semibold">Group by</span>
            <select
              value={grouping}
              onChange={(e) => {
                setParam('group', e.target.value === 'none' ? null : e.target.value);
              }}
              className={select}
            >
              {(Object.keys(GROUPINGS) as MakerGrouping[]).map((key) => (
                <option key={key} value={key}>
                  {GROUPINGS[key]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Grouped, a pill for each kind of equipment goes down to it, and
            each heading has a way back up (the owner, 2026-12-18). */}
        {grouping === 'type' && sections.length > 1 ? (
          <nav aria-label="Equipment types" className="mt-2 flex flex-wrap gap-2">
            {sections.map(([group]) => (
              <button
                key={group ?? 'none'}
                type="button"
                onClick={() => {
                  document
                    .getElementById(sectionId(group))
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="min-h-[36px] rounded-full border border-line bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-ink2 transition-colors hover:border-emphasis hover:bg-tint"
              >
                {group ?? 'Nothing listed yet'}
              </button>
            ))}
          </nav>
        ) : null}

        {sections.map(([group, list]) => (
          <section
            key={group ?? 'all'}
            id={grouping === 'type' ? sectionId(group) : undefined}
            className={grouping === 'type' ? 'mt-5 scroll-mt-3' : 'mt-3'}
          >
            {grouping === 'type' ? (
              <div className="mb-2.5 flex items-center justify-between gap-3">
                <h2 className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
                  {group ?? 'Nothing listed yet'}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="flex min-h-[32px] items-center gap-1 rounded-full px-2.5 font-bold font-head text-[0.75rem] text-emphasis hover:bg-tint"
                >
                  <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
                  Back to top
                </button>
              </div>
            ) : null}
            <ul className="grid grid-cols-3 gap-2 md:gap-3">
              {list.map((row) => {
                const logo = row.maker.logoPath ? logos.get(row.maker.logoPath) : undefined;
                const picture = row.cover ? pictures.get(row.cover) : undefined;
                return (
                  <li key={row.maker.slug} className="flex">
                    <Link
                      to={makerPath(row.maker.slug)}
                      className="flex w-full flex-col overflow-hidden rounded-[14px] border border-line bg-paper shadow-[0_4px_12px_rgba(10,20,35,.08)] transition-shadow hover:shadow-[0_8px_20px_rgba(10,20,35,.16)]"
                    >
                      <span className="grid aspect-square place-items-center overflow-hidden bg-white">
                        {logo ? (
                          <img
                            src={logo}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-contain"
                          />
                        ) : picture ? (
                          <img
                            src={picture}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-contain p-1.5"
                          />
                        ) : (
                          <Factory aria-hidden="true" className="h-7 w-7 text-line" />
                        )}
                      </span>
                      <span className="flex flex-1 flex-col border-line border-t px-2 py-2">
                        <span className="line-clamp-2 font-bold font-head text-[0.8125rem] text-ink leading-tight [overflow-wrap:anywhere]">
                          {row.maker.name}
                        </span>
                        {row.maker.country ? (
                          <span className="mt-0.5 truncate text-[0.6875rem] text-grey">
                            {row.maker.country}
                          </span>
                        ) : null}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
