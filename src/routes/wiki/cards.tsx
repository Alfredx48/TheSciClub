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
  picture,
  tiled = false,
  products,
  kinds,
}: {
  to: string;
  name: string;
  /** Left out on a group's page, where the kinds' names say enough (the owner, 2026-12-07). */
  description?: string;
  /** A product's picture, as a signed address, shown in the tile. */
  picture?: string | undefined;
  /** The bigger card with a picture tile, for a kind on a group's page. */
  tiled?: boolean;
  products: readonly EquipmentSummary[];
  /** For a group: how many kinds it holds. */
  kinds?: number;
}) {
  const makers = new Set(products.map((product) => product.manufacturer)).size;
  const range = priceRange(products);
  return (
    <Link
      to={to}
      className={`flex items-center gap-3.5 rounded-[14px] border border-line bg-paper transition-colors hover:border-emphasis hover:bg-tint ${tiled ? 'p-3' : 'px-3.5 py-3'}`}
    >
      {tiled ? (
        <span className="grid h-[88px] w-[88px] flex-none place-items-center overflow-hidden rounded-[12px] border border-line bg-white">
          {picture ? (
            <img src={picture} alt="" className="h-full w-full object-contain p-1" />
          ) : null}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span
          className={`block font-bold font-head text-ink leading-snug ${tiled ? 'text-[1rem]' : 'text-[0.9375rem]'}`}
        >
          {name}
        </span>
        {description ? (
          <span className="mt-0.5 block text-[0.8125rem] text-ink2 leading-snug">
            {description}
          </span>
        ) : null}
        <span className="mt-1 block text-[0.78125rem] text-grey">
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
