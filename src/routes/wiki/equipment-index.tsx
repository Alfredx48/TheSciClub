import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import {
  categoriesByGroup,
  type EquipmentSummary,
  priceRange,
  useCanEditEquipment,
  useEquipmentIndex,
} from '@/lib/equipment';

/**
 * The Wiki pill on Chat (2026-12-01): the equipment wiki's categories under
 * their group headings, each with how many products and makers it has and
 * what they cost. Every number is counted from the products themselves.
 */
export function EquipmentIndex() {
  const { value, loading, error } = useEquipmentIndex();
  const canEdit = useCanEditEquipment();

  return (
    <div>
      <h2 className="mt-1 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
        Equipment wiki
      </h2>
      <p className="mt-1 text-[0.78125rem] text-grey leading-[1.45]">
        Adaptive sports equipment: what it is, what it costs and who it suits, from the makers' and
        sellers' own pages. Kept up to date by the club's administrators and org admins.
      </p>

      {loading && !value ? (
        <LoadingCards label="Loading the wiki…" count={4} height={84} className="mt-3" />
      ) : error ? (
        <div className="py-10 text-center">
          <p className="text-[0.875rem] text-ink2 leading-relaxed">Could not load the wiki.</p>
          <p className="mt-2 text-[0.78125rem] text-grey leading-relaxed">{error}</p>
        </div>
      ) : value?.categories.length === 0 ? (
        <p className="py-10 text-center text-[0.875rem] text-grey leading-relaxed">
          Nothing in the wiki yet.
        </p>
      ) : value ? (
        categoriesByGroup(value.categories).map(([group, categories]) => (
          <section key={group} aria-labelledby={`wiki-group-${group}`} className="mt-4">
            <h3
              id={`wiki-group-${group}`}
              className="mb-2 font-bold font-head text-[1rem] text-ink"
            >
              {group}
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {categories.map((category) => (
                <CategoryCard
                  key={category.id}
                  id={category.id}
                  name={category.name}
                  description={category.description}
                  products={value.products.filter(
                    (product) => product.categoryId === category.id && !product.hidden,
                  )}
                />
              ))}
            </div>
          </section>
        ))
      ) : null}

      {canEdit && value && value.categories.length > 0 ? (
        <Link
          to="/chat/wiki/new"
          className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis border-dashed font-bold font-head text-[0.9375rem] text-emphasis transition-colors hover:bg-tint"
        >
          Add a product
        </Link>
      ) : null}
    </div>
  );
}

function CategoryCard({
  id,
  name,
  description,
  products,
}: {
  id: string;
  name: string;
  description: string;
  products: EquipmentSummary[];
}) {
  const makers = new Set(products.map((product) => product.manufacturer)).size;
  const range = priceRange(products);
  return (
    <Link
      to={`/chat/wiki/c/${id}`}
      className="flex items-center gap-3 rounded-[14px] border border-line bg-paper px-3.5 py-3 transition-colors hover:border-emphasis hover:bg-tint"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-bold font-head text-[0.9375rem] text-ink leading-snug">
          {name}
        </span>
        {description ? (
          <span className="mt-0.5 block text-[0.8125rem] text-ink2 leading-snug">
            {description}
          </span>
        ) : null}
        <span className="mt-1.5 block text-[0.78125rem] text-grey">
          {products.length} {products.length === 1 ? 'product' : 'products'} · {makers}{' '}
          {makers === 1 ? 'maker' : 'makers'}
          {range ? ` · ${range}` : ''}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none text-grey" />
    </Link>
  );
}
