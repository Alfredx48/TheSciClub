import { Link, useParams } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import {
  categoriesByGroup,
  groupSlug,
  priceRange,
  sortEquipment,
  useEquipmentIndex,
} from '@/lib/equipment';
import { usePhotoUrls } from '@/lib/photos';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';
import { WikiCard } from '@/routes/wiki/cards';

/**
 * One group of the equipment wiki, such as Handcycles: its kinds, each
 * opening its list of products (the owner, 2026-12-01). Each kind shows the
 * picture of the first product in its list that has one (the owner,
 * 2026-12-07).
 */
export default function EquipmentGroupPage() {
  const { group: slug } = useParams<{ group: string }>();
  const { value, loading, error } = useEquipmentIndex();
  const found = categoriesByGroup(value?.categories ?? []).find(
    ([name]) => groupSlug(name) === slug,
  );
  const shown = (value?.products ?? []).filter((product) => !product.hidden);
  // The list's own first order, so the picture is the first one it shows.
  const covers = new Map(
    (found?.[1] ?? []).map((category) => [
      category.id,
      sortEquipment(
        shown.filter((product) => product.categoryId === category.id),
        'maker',
      ).find((product) => product.photoPath)?.photoPath,
    ]),
  );
  const pictures = usePhotoUrls([...covers.values()], 'thumb');

  if (loading && !value) {
    return (
      <div className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto w-full max-w-[720px]">
          <LoadingCards label="Loading…" count={4} height={112} />
        </div>
      </div>
    );
  }
  if (error || !found) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[0.875rem] text-ink2">{error ?? 'Nothing here.'}</p>
        <Link
          to="/chat?segment=wiki"
          className="mt-4 inline-block font-bold font-head text-[0.9375rem] text-emphasis"
        >
          Back to the wiki
        </Link>
      </div>
    );
  }

  const [name, categories] = found;
  const inGroup = shown.filter((product) =>
    categories.some((category) => category.id === product.categoryId),
  );
  const makers = new Set(inGroup.map((product) => product.manufacturer)).size;
  const range = priceRange(inGroup);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-6 md:px-6">
        <WikiBreadcrumbs trail={[]} />
        <h1 className="mt-0.5 font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          {name}
        </h1>
        <p className="mt-1.5 text-[0.8125rem] text-grey">
          {inGroup.length} {inGroup.length === 1 ? 'product' : 'products'} · {makers}{' '}
          {makers === 1 ? 'maker' : 'makers'}
          {range ? ` · ${range} where a price is listed` : ''}
        </p>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
          {categories.map((category) => {
            const cover = covers.get(category.id);
            return (
              <WikiCard
                key={category.id}
                to={`/chat/wiki/c/${category.id}`}
                name={category.name}
                picture={cover ? pictures.get(cover) : undefined}
                tiled
                products={shown.filter((product) => product.categoryId === category.id)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
