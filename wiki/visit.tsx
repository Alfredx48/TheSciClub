import { ChevronRight } from 'lucide-react';
import { type ReactNode, use, useState } from 'react';
import { type Place, pageOf } from './organizations';
import { Sheet } from './sheet';
import { OpenContext, PageLink } from './shell';

/**
 * A tap on a pin goes to the page of the organization there. Only where several organizations
 * share one address is there something to choose first.
 */
export function useVisit(places: readonly Place[]): [(ids: string[]) => void, ReactNode] {
  const open = use(OpenContext);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const at = (ids: readonly string[]) => [
    ...new Set(places.filter(({ id }) => ids.includes(id)).map((place) => place.organization)),
  ];
  const visit = (ids: string[]) => {
    const [first, second] = at(ids);
    if (first && !second) open(pageOf(first));
    else setPicked(ids);
  };
  const choices = at(picked);
  return [
    visit,
    choices.length > 0 && (
      <Sheet
        title={`${choices.length} at this address`}
        onClose={() => {
          setPicked([]);
        }}
      >
        <ul className="divide-y divide-line px-5 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {choices.map((organization) => (
            <li key={organization.id}>
              <PageLink
                page={pageOf(organization)}
                className="flex min-h-13 items-center justify-between gap-3 py-2 font-bold text-emphasis hover:underline"
              >
                {organization.name}
                <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0" />
              </PageLink>
            </li>
          ))}
        </ul>
      </Sheet>
    ),
  ];
}
