import { Package } from 'lucide-react';
import { useState } from 'react';
import type { Found } from './guide-search';
import { LINK, PageLink } from './shell';
import { SPORTS } from './sports';

/** Guides and equipment that a search found, as buttons: what each is called, and what it is. */
export function GuideLinks({ found, few }: { found: readonly Found[]; few: number }) {
  const [all, setAll] = useState(false);
  const rest = found.length - few;
  return (
    <>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {found.slice(0, all ? undefined : few).map(({ page, name, what, sport }) => {
          const Icon = SPORTS.find(({ id }) => id === sport)?.icon ?? Package;
          return (
            <li key={page}>
              <PageLink
                page={page}
                className="flex h-full min-h-14 items-center gap-3 rounded-xl border border-line bg-paper px-3.5 py-2 hover:border-emphasis"
              >
                <Icon aria-hidden="true" className="h-6 w-6 shrink-0 text-emphasis" />
                <span className="min-w-0">
                  <span className="block font-bold text-emphasis leading-snug underline underline-offset-4">
                    {name}
                  </span>
                  <span className="block text-[0.9375rem] text-ink2">{what}</span>
                </span>
              </PageLink>
            </li>
          );
        })}
      </ul>
      {!all && rest > 0 && (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${LINK} mt-1 min-h-11`}
        >
          Show {rest} more guides and products
        </button>
      )}
    </>
  );
}
