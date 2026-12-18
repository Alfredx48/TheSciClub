import { ChevronRight, Factory } from 'lucide-react';
import { Link } from 'react-router-dom';
import { LoadingCards } from '@/components/loading-cards';
import {
  categoriesByGroup,
  type EquipmentSummary,
  groupSlug,
  useCanEditEquipment,
  useEquipmentIndex,
  useWaitingSuggestions,
} from '@/lib/equipment';
import { WikiCard } from '@/routes/wiki/cards';

/**
 * The Wiki pill on Chat (2026-12-01): the equipment wiki's groups, each
 * opening a page of its kinds (the owner, 2026-12-01: "click Wiki then hand
 * Cycles then it pops up the four different types"). Every number is
 * counted from the products themselves.
 */
export function EquipmentIndex() {
  const { value, loading, error } = useEquipmentIndex();
  const canEdit = useCanEditEquipment();
  // Editors see how many members' suggestions are waiting (20261203230000).
  const waiting = useWaitingSuggestions(canEdit);
  const waitingCount = waiting.value?.length ?? 0;

  return (
    <div>
      <h2 className="mt-1 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
        Equipment wiki
      </h2>
      <p className="mt-1 text-[0.78125rem] text-grey leading-[1.45]">
        Adaptive sports equipment: what it is, what it costs and who it suits, from the makers' and
        sellers' own pages. Kept up to date by the club's administrators, org admins and mentors,
        and any member can suggest a change.
      </p>

      {canEdit && waitingCount > 0 ? (
        <Link
          to="/chat/wiki/suggestions"
          className="mt-3 flex min-h-[44px] items-center justify-between rounded-[13px] border border-[#E9D79A] bg-[#FFF7DF] px-3.5 font-bold font-head text-[0.875rem] text-[#4A3B0B] hover:bg-[#FFF0C7]"
        >
          <span>Suggested changes waiting</span>
          <span className="rounded-full bg-[#4A3B0B] px-2 py-0.5 text-[0.75rem] text-white">
            {waitingCount}
          </span>
        </Link>
      ) : null}

      {loading && !value ? (
        <LoadingCards label="Loading the wiki…" count={2} height={84} className="mt-3" />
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
        <>
          {/* Makers above the kinds of equipment, not beside them: a maker
              cuts across every kind, so it is not one more card among
              Handcycles, Surfing and Archery, and it stays in sight however
              many kinds there come to be (the owner, 2026-12-17). */}
          <MakersBar products={value.products} />
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {categoriesByGroup(value.categories).map(([group, categories]) => {
              const ids = new Set(categories.map((category) => category.id));
              return (
                <WikiCard
                  key={group}
                  to={`/chat/wiki/g/${groupSlug(group)}`}
                  name={group}
                  description={categories.map((category) => category.name).join(', ')}
                  kinds={categories.length}
                  products={value.products.filter(
                    (product) => ids.has(product.categoryId) && !product.hidden,
                  )}
                />
              );
            })}
          </div>
        </>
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

/** A slim row to every maker, counted from the products members can see. */
function MakersBar({ products }: { products: readonly EquipmentSummary[] }) {
  const makers = new Set(products.filter((p) => !p.hidden).map((p) => p.manufacturer)).size;
  if (makers === 0) return null;
  return (
    <Link
      to="/chat/wiki/makers"
      className="mt-3 flex min-h-[48px] items-center gap-3 rounded-[14px] border border-line bg-paper px-3.5 transition-colors hover:border-emphasis hover:bg-tint"
    >
      <Factory aria-hidden="true" className="h-[18px] w-[18px] flex-none text-emphasis" />
      <span className="flex-1 font-bold font-head text-[0.9375rem] text-ink">Browse by maker</span>
      <span className="text-[0.8125rem] text-grey">{makers}</span>
      <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none text-grey" />
    </Link>
  );
}
