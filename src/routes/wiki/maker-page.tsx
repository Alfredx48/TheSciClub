import { ExternalLink, Pencil } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import {
  categoriesByGroup,
  siteName,
  sortEquipment,
  useCanEditEquipment,
  useEquipmentIndex,
  useEquipmentMakers,
} from '@/lib/equipment';
import { usePhotoUrl, usePhotoUrls } from '@/lib/photos';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';
import { PRODUCT_GRID, ProductCard } from '@/routes/wiki/cards';

/**
 * One maker of the equipment wiki (20261217160000): who they are, their
 * site, and everything of theirs in the wiki, under each kind it is listed
 * as, whatever the equipment. Each product's page links here.
 */
export default function EquipmentMakerPage() {
  const { slug } = useParams<{ slug: string }>();
  const makers = useEquipmentMakers();
  const index = useEquipmentIndex();
  const canEdit = useCanEditEquipment();
  const maker = makers.value?.find((m) => m.slug === slug) ?? null;
  const products = sortEquipment(
    (index.value?.products ?? []).filter(
      (p) => maker !== null && p.manufacturer === maker.name && (canEdit || !p.hidden),
    ),
    'model',
  );
  const logo = usePhotoUrl(maker?.logoPath);
  const pictures = usePhotoUrls(
    products.map((p) => p.photoPath),
    'thumb',
  );

  if ((makers.loading && !makers.value) || (index.loading && !index.value)) {
    return (
      <div className="flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto w-full max-w-[720px]">
          <LoadingCards label="Loading…" count={3} height={240} />
        </div>
      </div>
    );
  }
  if (makers.error || index.error || !maker) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[0.875rem] text-ink2">
          {makers.error ?? index.error ?? 'No such maker.'}
        </p>
        <Link
          to="/chat/wiki/makers"
          className="mt-4 inline-block font-bold font-head text-[0.9375rem] text-emphasis"
        >
          All the manufacturers
        </Link>
      </div>
    );
  }

  // Under each kind, in the wiki's own order; the group named when there are
  // several, so "Racing" under Handcycles and under Wheelchairs differ.
  const sections = categoriesByGroup(index.value?.categories ?? []).flatMap(([group, kinds]) =>
    kinds.map((kind) => ({
      kind,
      group,
      items: products.filter((p) => p.categoryId === kind.id),
    })),
  );
  const filled = sections.filter((section) => section.items.length > 0);
  const groups = new Set(filled.map((section) => section.group));

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-6 md:px-6">
        <WikiBreadcrumbs trail={[{ label: 'Manufacturers', to: '/chat/wiki/makers' }]} />
        {/* Its logo where there is one (20261217180000); no initials tile
            (the owner, 2026-12-17). */}
        <div className="mt-1 flex items-start gap-3">
          {logo ? (
            <img
              src={logo}
              alt=""
              className="h-16 w-16 flex-none rounded-[14px] border border-line bg-white object-contain"
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <h1 className="font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em] [overflow-wrap:anywhere]">
              {maker.name}
            </h1>
            <p className="mt-0.5 text-[0.8125rem] text-grey">
              {[
                maker.country,
                `${products.length} ${products.length === 1 ? 'product' : 'products'}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          {canEdit ? (
            <Link
              to={`/chat/wiki/m/${maker.slug}/edit`}
              className="mt-1 flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border border-line bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-ink2 transition-colors hover:bg-tint"
            >
              <Pencil aria-hidden="true" className="h-4 w-4" />
              Edit
            </Link>
          ) : null}
        </div>

        {maker.about ? (
          <p className="mt-3 text-[0.9375rem] text-ink leading-relaxed">{maker.about}</p>
        ) : null}
        {maker.website ? (
          <a
            href={maker.website}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-tint px-3.5 font-bold font-head text-[0.8125rem] text-emphasis hover:bg-line"
          >
            {siteName(maker.website)}
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        ) : null}

        {filled.length === 0 ? (
          <p className="mt-5 rounded-[14px] border border-line bg-paper px-3.5 py-6 text-center text-[0.875rem] text-grey">
            Nothing of theirs is in the wiki yet.
          </p>
        ) : null}
        {filled.map(({ kind, group, items }) => (
          <section key={kind.id} className="mt-6">
            <h2 className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
              <Link to={`/chat/wiki/c/${kind.id}`} className="hover:text-emphasis">
                {groups.size > 1 ? `${group}: ${kind.name}` : kind.name}
              </Link>
            </h2>
            <ul className={`mt-2.5 ${PRODUCT_GRID}`}>
              {items.map((product) => (
                <li key={product.id} className="flex">
                  <ProductCard
                    product={product}
                    picture={product.photoPath ? pictures.get(product.photoPath) : undefined}
                    showMaker={false}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
