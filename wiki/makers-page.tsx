import { Find } from './lazy-find';
import { MAKER_COUNT } from './organization';
import { LINK, PageLink, SUGGEST, WIDTH } from './shell';
import { HANDCYCLING_ONLY } from './sports';

/** Everyone who makes handcycles, on a map. */
export function MakersPage() {
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink
        page={HANDCYCLING_ONLY ? 'sport=cycling' : 'equipment='}
        part={HANDCYCLING_ONLY ? '#types' : ''}
        className={`${LINK} inline-flex min-h-11 items-center`}
      >
        {HANDCYCLING_ONLY ? 'Types of handcycles' : 'Sports equipment'}
      </PageLink>
      <h1 className="mt-1 font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        {HANDCYCLING_ONLY ? 'Handcycle makers' : 'Equipment makers'}
      </h1>
      <p className="mt-3 mb-6 max-w-[42rem] text-[1.125rem]">
        {MAKER_COUNT} makers, what they sell and for how much.
      </p>
      <Find kind="makers" />
      <p className="mt-6">
        Do you make {HANDCYCLING_ONLY ? 'handcycles' : 'adaptive equipment'}?{' '}
        <a href={SUGGEST} className={LINK}>
          Add photos or details of your company
        </a>
      </p>
    </main>
  );
}
