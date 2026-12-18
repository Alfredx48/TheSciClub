import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type EquipmentSummary, priceRange } from '@/lib/equipment';
import { gradientFor } from '@/routes/peers/member-card';

/**
 * A product as a big card, as on Peers (the owner, 2026-12-07): the picture is
 * most of the card, the maker and model under it, and the price on a pill
 * when there is one. Not the drive: too much text. Makers' pictures are
 * mostly on white, so the picture is shown whole on white rather than under
 * the name as a member's photograph is. A list of them is two a row on a
 * phone, three on a wider screen (PRODUCT_GRID).
 */
export function ProductCard({
  product,
  picture,
  showMaker = true,
}: {
  product: EquipmentSummary;
  picture: string | undefined;
  /** Left out on the maker's own page, where every card would repeat it. */
  showMaker?: boolean;
}) {
  const [from, to] = gradientFor(product.id);
  return (
    <Link
      to={`/chat/wiki/${product.id}`}
      className="flex w-full flex-col overflow-hidden rounded-[18px] border border-line bg-paper shadow-[0_6px_18px_rgba(10,20,35,.10)] transition-shadow hover:shadow-[0_10px_26px_rgba(10,20,35,.18)]"
    >
      <span
        className="relative grid aspect-square place-items-center overflow-hidden bg-white"
        style={picture ? undefined : { background: `linear-gradient(150deg, ${from}, ${to})` }}
      >
        {picture ? (
          <img
            src={picture}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-contain p-2.5"
          />
        ) : (
          <span
            aria-hidden="true"
            className="font-extrabold font-display text-[64px] text-white opacity-[0.16] tracking-[-0.01em]"
          >
            {product.manufacturer.slice(0, 2).toUpperCase()}
          </span>
        )}
        {product.hidden ? (
          <span className="absolute top-2 right-2 rounded-full bg-navy px-2 py-[4px] font-bold text-[0.625rem] text-white uppercase">
            Hidden
          </span>
        ) : null}
      </span>
      <span className="flex flex-1 flex-col items-start border-line border-t px-3 py-2.5">
        {showMaker ? (
          <span className="block w-full truncate font-semibold text-[0.75rem] text-grey">
            {product.manufacturer}
          </span>
        ) : null}
        <span className="mt-0.5 block w-full font-extrabold font-display text-[1rem] text-ink leading-tight tracking-[-0.01em] [overflow-wrap:anywhere]">
          {product.model}
        </span>
        {/* No pill without a price (the owner, 2026-12-07). */}
        {product.priceUsd !== null ? (
          <span className="mt-2 rounded-full bg-tint px-2.5 py-[6px] font-bold text-[0.75rem] text-ink leading-none">
            ${Math.round(product.priceUsd).toLocaleString('en-US')}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

export const PRODUCT_GRID = 'grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5';

/** A maker's square: its initials on its own colours, as a member without a photo has. */
export function MakerTile({
  maker,
  size,
}: {
  maker: { slug: string; name: string };
  size: number;
}) {
  const [from, to] = gradientFor(maker.slug);
  const initials = maker.name
    .split(/[\s-]+/)
    .filter((word) => /^[A-Za-z0-9]/.test(word))
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="grid flex-none place-items-center rounded-[12px] font-extrabold font-display text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: `linear-gradient(150deg, ${from}, ${to})`,
      }}
    >
      {initials || maker.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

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
