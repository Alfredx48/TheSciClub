import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import {
  categoriesByGroup,
  makerPath,
  useCanEditEquipment,
  useEquipmentIndex,
  useEquipmentMakers,
} from '@/lib/equipment';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';
import { MakerTile } from '@/routes/wiki/cards';

/**
 * Every maker in the wiki, A to Z, across every kind of equipment (the owner,
 * 2026-12-17: makers are the wiki's own, not organizations). Each opens its
 * page of products. A maker with nothing members can see is left out, except
 * for editors.
 */
export default function EquipmentMakersPage() {
  const makers = useEquipmentMakers();
  const index = useEquipmentIndex();
  const canEdit = useCanEditEquipment();

  if ((makers.loading && !makers.value) || (index.loading && !index.value)) {
    return (
      <div className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto w-full max-w-[720px]">
          <LoadingCards label="Loading the makers…" count={6} height={72} />
        </div>
      </div>
    );
  }
  if (makers.error || index.error || !makers.value || !index.value) {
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

  const { categories, products: all } = index.value;
  const groupOf = new Map(categories.map((c) => [c.id, c.groupName]));
  const groupOrder = categoriesByGroup(categories).map(([group]) => group);
  const rows = makers.value
    .map((maker) => {
      const products = all.filter((p) => p.manufacturer === maker.name && (canEdit || !p.hidden));
      const groups = groupOrder.filter((group) =>
        products.some((p) => groupOf.get(p.categoryId) === group),
      );
      return { maker, count: products.length, groups };
    })
    .filter((row) => row.count > 0 || canEdit);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-6 md:px-6">
        <WikiBreadcrumbs trail={[]} />
        <h1 className="mt-0.5 font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          Makers
        </h1>
        <p className="mt-1.5 text-[0.8125rem] text-grey">
          {rows.length} {rows.length === 1 ? 'maker' : 'makers'}, A to Z
        </p>

        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {rows.map(({ maker, count, groups }) => (
            <li key={maker.slug}>
              <Link
                to={makerPath(maker.slug)}
                className="flex items-center gap-3 rounded-[14px] border border-line bg-paper p-2.5 transition-colors hover:border-emphasis hover:bg-tint"
              >
                <MakerTile maker={maker} size={48} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold font-head text-[0.9375rem] text-ink leading-snug">
                    {maker.name}
                  </span>
                  <span className="mt-0.5 block truncate text-[0.78125rem] text-grey">
                    {[maker.country, `${count} ${count === 1 ? 'product' : 'products'}`, ...groups]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none text-grey" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
