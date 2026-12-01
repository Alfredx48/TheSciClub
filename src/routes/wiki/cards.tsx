import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type EquipmentSummary, priceRange } from '@/lib/equipment';

/**
 * A card that opens a part of the equipment wiki: a group (Handcycles) on the
 * Wiki pill, or one kind (Attachable handcycles) on a group's page. Its
 * counts and price range are worked out from the products under it.
 */
export function WikiCard({
  to,
  name,
  description,
  products,
  kinds,
}: {
  to: string;
  name: string;
  description: string;
  products: readonly EquipmentSummary[];
  /** For a group: how many kinds it holds. */
  kinds?: number;
}) {
  const makers = new Set(products.map((product) => product.manufacturer)).size;
  const range = priceRange(products);
  return (
    <Link
      to={to}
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
          {kinds !== undefined ? `${kinds} ${kinds === 1 ? 'kind' : 'kinds'} · ` : ''}
          {products.length} {products.length === 1 ? 'product' : 'products'} · {makers}{' '}
          {makers === 1 ? 'maker' : 'makers'}
          {range ? ` · ${range}` : ''}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none text-grey" />
    </Link>
  );
}
