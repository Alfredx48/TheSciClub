import { ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import { priceRange, useCanEditEquipment, useEquipmentIndex } from '@/lib/equipment';
import { usePhotoUrls } from '@/lib/photos';

/**
 * One category of the equipment wiki: its products, by maker, each opening
 * its own page. Rows rather than the prototype's table: a table of six
 * columns does not fit a phone, and the phone is the design.
 */
export default function EquipmentCategoryPage() {
  const { categoryId } = useParams<{ categoryId: string }>();
  const { value, loading, error } = useEquipmentIndex();
  const canEdit = useCanEditEquipment();
  const category = value?.categories.find((c) => c.id === categoryId) ?? null;
  const products = (value?.products ?? []).filter((p) => p.categoryId === categoryId);
  const shown = products.filter((p) => !p.hidden);
  const pictures = usePhotoUrls(
    products.map((p) => p.photoPath),
    'thumb',
  );

  if (loading && !value) {
    return (
      <div className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto w-full max-w-[720px]">
          <LoadingCards label="Loading…" count={6} height={64} rows />
        </div>
      </div>
    );
  }
  if (error || !category) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[0.875rem] text-ink2">{error ?? 'No such category.'}</p>
        <Link
          to="/chat?segment=wiki"
          className="mt-4 inline-block font-bold font-head text-[0.9375rem] text-emphasis"
        >
          Back to the wiki
        </Link>
      </div>
    );
  }

  const makers = new Set(shown.map((p) => p.manufacturer)).size;
  const range = priceRange(shown);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-6 md:px-6">
        <p className="font-semibold text-[0.78125rem] text-grey uppercase tracking-[0.08em]">
          {category.groupName}
        </p>
        <h1 className="mt-0.5 font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          {category.name}
        </h1>
        {category.description ? (
          <p className="mt-1 text-[0.875rem] text-ink2 leading-snug">{category.description}</p>
        ) : null}
        <p className="mt-1.5 text-[0.8125rem] text-grey">
          {shown.length} {shown.length === 1 ? 'product' : 'products'} · {makers}{' '}
          {makers === 1 ? 'maker' : 'makers'}
          {range ? ` · ${range} where a price is listed` : ''}
        </p>

        <ul className="mt-4 rounded-[14px] border border-line bg-paper">
          {(canEdit ? products : shown).map((product) => {
            const picture = product.photoPath ? pictures.get(product.photoPath) : undefined;
            return (
              <li key={product.id} className="border-line border-b last:border-b-0">
                <Link
                  to={`/chat/wiki/${product.id}`}
                  className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-tint"
                >
                  <span className="grid h-12 w-12 flex-none place-items-center overflow-hidden rounded-[10px] bg-tint">
                    {picture ? (
                      <img src={picture} alt="" className="h-full w-full object-contain" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="font-bold font-head text-[0.8125rem] text-grey"
                      >
                        {product.manufacturer.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold font-head text-[0.9375rem] text-ink leading-snug">
                      {product.model}
                      {product.hidden ? (
                        <span className="ml-2 rounded-full bg-tint px-2 py-0.5 font-semibold text-[0.6875rem] text-grey">
                          Hidden
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-[0.8125rem] text-ink2 leading-snug">
                      {product.manufacturer}
                      {product.subType ? ` · ${product.subType}` : ''}
                    </span>
                  </span>
                  <span className="flex-none text-right text-[0.8125rem] text-ink">
                    {product.priceUsd !== null
                      ? `$${Math.round(product.priceUsd).toLocaleString('en-US')}`
                      : '—'}
                  </span>
                  <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none text-grey" />
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-[0.75rem] text-grey leading-snug">
          Prices are in US dollars where the source gives one; each product's page has the price as
          its source lists it.
        </p>

        {canEdit ? (
          <Link
            to={`/chat/wiki/new?category=${category.id}`}
            className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis border-dashed font-bold font-head text-[0.9375rem] text-emphasis transition-colors hover:bg-tint"
          >
            Add a product here
          </Link>
        ) : null}
      </div>
    </div>
  );
}
