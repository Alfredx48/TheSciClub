import { Find } from './find';
import { MAKER_COUNT } from './organizations';
import { LINK, PageLink, SUGGEST, WIDTH } from './shell';

/** Everyone who makes handcycles, on a map. */
export function MakersPage() {
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink
        page="sport=cycling"
        part="#types"
        className={`${LINK} inline-flex min-h-11 items-center`}
      >
        Types of handcycles
      </PageLink>
      <h1 className="mt-1 font-bold font-display text-[2.125rem] text-emphasis leading-[1.1] sm:text-[2.875rem]">
        Handcycle makers
      </h1>
      <p className="mt-3 mb-6 max-w-[42rem] text-[1.125rem]">
        {MAKER_COUNT} companies, what they sell and for how much.
      </p>
      <Find kind="makers" />
      <p className="mt-6">
        Do you make handcycles?{' '}
        <a href={SUGGEST} className={LINK}>
          Add or correct your company
        </a>
      </p>
    </main>
  );
}
