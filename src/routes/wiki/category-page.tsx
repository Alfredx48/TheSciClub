import { Link, useParams, useSearchParams } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import { SegmentPills } from '@/components/segment-pills';
import {
  DRIVE_LABELS,
  type Drive,
  driveOf,
  type EquipmentSort,
  groupSlug,
  kindsOf,
  priceRange,
  SORT_LABELS,
  sortEquipment,
  useCanEditEquipment,
  useEquipmentIndex,
} from '@/lib/equipment';
import { usePhotoUrls } from '@/lib/photos';
import { gradientFor } from '@/routes/peers/member-card';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';

/**
 * One category of the equipment wiki: its products, each opening its own
 * page. Cards rather than the prototype's table: a table of six columns does
 * not fit a phone, and the phone is the design.
 *
 * Sorted by maker, price or model, and narrowed to how they move (arm-powered,
 * e-assist, motor only), the owner, 2026-12-01. Both are in the address, so
 * Back from a product returns to the same list.
 */
export default function EquipmentCategoryPage() {
  const { categoryId } = useParams<{ categoryId: string }>();
  const [params, setParams] = useSearchParams();
  const { value, loading, error } = useEquipmentIndex();
  const canEdit = useCanEditEquipment();
  const category = value?.categories.find((c) => c.id === categoryId) ?? null;
  const products = (value?.products ?? []).filter((p) => p.categoryId === categoryId);
  const shown = products.filter((p) => !p.hidden);

  const asked = params.get('sort');
  const sortBy: EquipmentSort = asked && asked in SORT_LABELS ? (asked as EquipmentSort) : 'maker';
  const drives = (Object.keys(DRIVE_LABELS) as Drive[]).filter((drive) =>
    shown.some((p) => driveOf(p.propulsion) === drive),
  );
  const askedDrive = params.get('drive');
  const drive: Drive | 'all' =
    askedDrive && drives.includes(askedDrive as Drive) ? (askedDrive as Drive) : 'all';
  const setParam = (key: string, next: string | null) => {
    const copy = new URLSearchParams(params);
    if (next === null) copy.delete(key);
    else copy.set(key, next);
    // Replace: a filter is not a place to go back to.
    setParams(copy, { replace: true });
  };
  const listed = sortEquipment(
    (canEdit ? products : shown).filter((p) => drive === 'all' || driveOf(p.propulsion) === drive),
    sortBy,
  );
  const pictures = usePhotoUrls(
    products.map((p) => p.photoPath),
    'thumb',
  );

  if (loading && !value) {
    return (
      <div className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto w-full max-w-[720px]">
          <LoadingCards label="Loading…" count={3} height={240} />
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
        <WikiBreadcrumbs
          trail={[
            {
              label: category.groupName,
              to: `/chat/wiki/g/${groupSlug(category.groupName)}`,
              menu: kindsOf(value?.categories ?? [], category.groupName),
            },
          ]}
        />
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

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3">
          {drives.length > 1 ? (
            <SegmentPills
              segments={[
                ['all', 'All'] as const,
                ...drives.map((d) => [d, DRIVE_LABELS[d]] as const),
              ]}
              value={drive}
              onChange={(next) => {
                setParam('drive', next === 'all' ? null : next);
              }}
              className="mx-0 w-auto"
            />
          ) : (
            <span />
          )}
          <label className="flex items-center gap-2 py-1.5 text-[0.8125rem] text-ink2">
            <span className="font-semibold">Sort</span>
            <select
              value={sortBy}
              onChange={(e) => {
                setParam('sort', e.target.value === 'maker' ? null : e.target.value);
              }}
              className="min-h-[36px] rounded-[10px] border-[1.6px] border-line bg-paper px-2 text-[0.8125rem] text-ink outline-none focus:border-emphasis"
            >
              {(Object.keys(SORT_LABELS) as EquipmentSort[]).map((key) => (
                <option key={key} value={key}>
                  {SORT_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {listed.length === 0 ? (
          <p className="mt-3 rounded-[14px] border border-line bg-paper px-3.5 py-6 text-center text-[0.875rem] text-grey">
            None of these is {drive === 'all' ? 'listed' : DRIVE_LABELS[drive].toLowerCase()}.
          </p>
        ) : null}
        {/* Big cards, as on Peers (the owner, 2026-12-07): the picture is most
            of the card, the maker and model under it, and the price on a pill
            when there is one. Not the drive: too much text. Two a row on a
            phone, three on a wider screen. Makers' pictures are mostly on
            white, so the picture is shown whole on white rather than under the
            name as a member's photograph is. */}
        <ul
          className={
            listed.length ? 'mt-3 grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5' : 'hidden'
          }
        >
          {listed.map((product) => {
            const picture = product.photoPath ? pictures.get(product.photoPath) : undefined;
            const [from, to] = gradientFor(product.id);
            return (
              <li key={product.id} className="flex">
                <Link
                  to={`/chat/wiki/${product.id}`}
                  className="flex w-full flex-col overflow-hidden rounded-[18px] border border-line bg-paper shadow-[0_6px_18px_rgba(10,20,35,.10)] transition-shadow hover:shadow-[0_10px_26px_rgba(10,20,35,.18)]"
                >
                  <span
                    className="relative grid aspect-square place-items-center overflow-hidden bg-white"
                    style={
                      picture
                        ? undefined
                        : { background: `linear-gradient(150deg, ${from}, ${to})` }
                    }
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
                    <span className="block w-full truncate font-semibold text-[0.75rem] text-grey">
                      {product.manufacturer}
                    </span>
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
