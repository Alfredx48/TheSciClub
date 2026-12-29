import { createContext, type MouseEvent, type ReactNode, use } from 'react';
import { AbleBodiedLogo } from './able-bodied-logo';
import { hrefOf, type Page } from './address';
import { CompareBar } from './compare-bar';
import { CountAgain, CountQuestion } from './count-question';
import { LanguageMenu } from './languages/language-menu';
import { languageNow } from './languages/words';
import { PRIVACY } from './privacy';
import { HANDCYCLING_ONLY } from './sports';

export const WIDTH = 'mx-auto w-full max-w-[76rem] px-4 sm:px-6';
export const HEADING = 'font-bold font-display text-[1.75rem] leading-tight sm:text-[2rem]';
export const LINK = 'font-bold text-emphasis underline underline-offset-4 hover:decoration-2';
/** worker.ts in cloudflare/wiki/ brings it from ablebodied.org. */
export const SUGGEST = 'https://wiki.ablebodied.org/update';
/** In the form these ids open another organization's name, so only the name is sent. */
const NAMED_OTHERWISE = ['ORG-083', 'ORG-511'];
/** The form with an organization filled in, by name too: it does not know every id. */
export const suggestFor = ({ id, name }: { id: string; name: string }) =>
  `${SUGGEST}?${NAMED_OTHERWISE.includes(id) ? '' : `org=${id}&`}name=${encodeURIComponent(name)}`;
/** The form with a handcycle filled in. It has its own names for these, which differ from the addresses here. */
export const suggestForHandcycle = ({ slug, name }: { slug: string; name: string }) =>
  `${SUGGEST}?handcycle=${slug.replace(/^quadrix-/, 'quadrix-quadrix-')}&name=${encodeURIComponent(name)}`;

/** The form with a manufacturer filled in. */
export const suggestForMaker = (name: string) => `${SUGGEST}?maker=${encodeURIComponent(name)}`;
/** The form with a piece of equipment filled in, whoever has one. */
export const suggestForItem = (name: string) => `${SUGGEST}?item=${encodeURIComponent(name)}`;
/** The form with a camp, or with an organization's grants, filled in. */
export const suggestForCamp = (id: string) => `${SUGGEST}?camp=${id}`;
export const suggestForGrants = (id: string) => `${SUGGEST}?grant=${id}`;
/** The form about a page's translation: what to correct goes in its own words. */
const suggestForWords = (page: Page) =>
  `${SUGGEST}?name=${encodeURIComponent(`Translation of ${hrefOf(page)}`)}`;
/** The form at its photos. */
export const photosIn = (form: string) => `${form}#photos`;

/** Opens a page, at one of its parts. */
export type Open = (page: Page, part?: string) => void;
export const OpenContext = createContext<Open>(() => undefined);

interface PageLinkProps {
  page: Page;
  /** An id on that page, with its #. */
  part?: string;
  /** The choice of several that is shown now. */
  current?: boolean;
  className?: string;
  children: ReactNode;
}

/** A link to another page of the wiki, which opens without loading everything again. */
export function PageLink({ page, part, current, className, children }: PageLinkProps) {
  const open = use(OpenContext);
  const onClick = (event: MouseEvent) => {
    // Opened in a new tab, it is an ordinary link.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    open(page, part);
  };
  return (
    <a
      href={hrefOf(page, part)}
      onClick={onClick}
      aria-current={current ? 'true' : undefined}
      className={className}
    >
      {children}
    </a>
  );
}

const NAV: readonly {
  page?: Page;
  part?: string;
  label: string;
  /** On a phone, where the whole name would push the menu onto one more row. */
  short?: string;
}[] = [
  { part: '#map', label: 'Map' },
  ...(HANDCYCLING_ONLY
    ? [{ page: 'sport=cycling' as const, label: 'Handcycles' }]
    : [
        { part: '#sports', label: 'Sports' },
        { page: 'equipment=' as const, label: 'Sports equipment', short: 'Equipment' },
      ]),
  { page: 'camps=', label: 'Camps' },
  { page: 'grants=', label: 'Grants' },
];
const CLUB = 'The SCI Club';
const ENTRY =
  'flex min-h-12 items-center px-1.5 font-bold sm:px-2.5 text-ink underline-offset-4 hover:underline';

function Header({ page }: { page: Page }) {
  return (
    <header className="border-line border-b bg-paper">
      <div className={`${WIDTH} flex flex-wrap items-center justify-between gap-x-2 sm:gap-x-8`}>
        <PageLink
          page=""
          className="flex min-h-14 items-center gap-2.5 py-1.5 font-bold font-display text-[1.25rem] text-emphasis"
        >
          <AbleBodiedLogo className="h-9 w-auto sm:h-11" />
          Wiki
        </PageLink>
        {/* On a phone beside the logo: the others fill the row under it. */}
        <div className="-mr-2 ml-auto flex items-center lg:order-last lg:ml-0">
          <PageLink page="" part="#join" className={`${ENTRY} max-[24rem]:hidden lg:hidden`}>
            {CLUB}
          </PageLink>
          <LanguageMenu page={page} />
        </div>
        <nav aria-label="Main" className="-mx-1.5 flex flex-wrap sm:-mx-2 lg:ml-auto">
          {NAV.map(({ page = '', part = '', label, short }) => (
            <PageLink key={label} page={page} part={part} className={ENTRY}>
              {short && <span className="md:hidden">{short}</span>}
              <span className={short && 'max-md:hidden'}>{label}</span>
            </PageLink>
          ))}
          <PageLink page="" part="#join" className={`${ENTRY} max-lg:hidden`}>
            {CLUB}
          </PageLink>
        </nav>
      </div>
    </header>
  );
}

/** Seen only when reached with the keyboard: past what comes before the part with this id. */
export function SkipTo({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a
      href={`#${id}`}
      onClick={(event) => {
        event.preventDefault();
        const part = document.getElementById(id);
        part?.focus({ preventScroll: true });
        part?.scrollIntoView();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-navy focus:px-5 focus:py-3 focus:font-bold focus:text-white"
    >
      {children}
    </a>
  );
}

const SOCIAL = [
  { name: 'YouTube', href: 'https://www.youtube.com/@AbleBodiedOrg' },
  { name: 'Facebook', href: 'https://www.facebook.com/AbleBodiedOrg/' },
  { name: 'Instagram', href: 'https://www.instagram.com/ablebodiedorg/' },
  { name: 'TikTok', href: 'https://www.tiktok.com/@ablebodiedorg' },
];

/** Who is behind the wiki, as at the foot of ablebodied.org (src/lib/site.ts there): change both. */
function AboutUs() {
  return (
    <div className={`${WIDTH} pb-6 text-[0.9375rem] text-ink2`}>
      <div className="border-line border-t pt-4">
        <p className="max-w-[60rem]">
          Able Bodied Inc. is a nonprofit, tax-exempt charitable organization (tax ID number
          99-3439521) under Section 501(c)(3) of the Internal Revenue Code. Donations are
          tax-deductible as allowed by law.
        </p>
        <p className="mt-2">
          Mailing address:{' '}
          <span translate="no">
            Able Bodied Inc., 1968 S. Coast Hwy #3742, Laguna Beach, CA 92651
          </span>
        </p>
        <p className="mt-2">Lessons in San Jose and Sebastopol, California, by appointment only</p>
        <div className="mt-1 flex flex-wrap gap-x-6">
          <a href={PRIVACY} className={`${LINK} flex min-h-11 items-center`}>
            Privacy policy
          </a>
          <a
            href="mailto:info@ablebodied.org"
            translate="no"
            className={`${LINK} flex min-h-11 items-center`}
          >
            info@ablebodied.org
          </a>
          <div className="flex flex-wrap gap-x-6">
            {SOCIAL.map(({ name, href }) => (
              <a
                key={name}
                href={href}
                translate="no"
                className={`${LINK} flex min-h-11 items-center`}
              >
                {name}
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What every page has around it. */
export function Shell({
  page,
  suggest = SUGGEST,
  children,
}: {
  page: Page;
  /** The form's address, for what the page is about. */
  suggest?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <SkipTo id="content">Skip the menu</SkipTo>
      <Header page={page} />
      <div id="content" tabIndex={-1} className="outline-none">
        {children}
      </div>
      <footer className="border-line border-t bg-paper">
        <div className={`${WIDTH} flex flex-wrap items-center gap-x-8 gap-y-1 py-5`}>
          <p>Know a place or a product?</p>
          <a href={suggest} className={`${LINK} flex min-h-11 items-center`}>
            Add photos or details
          </a>
          <PageLink page="sport=cycling" className={`${LINK} flex min-h-11 items-center`}>
            Cycling guide
          </PageLink>
          <a href="https://ablebodied.org" className={`${LINK} flex min-h-11 items-center`}>
            About Able Bodied
          </a>
          <CountAgain className={`${LINK} flex min-h-11 items-center`} />
          {languageNow() !== 'en' && (
            <p className="w-full text-ink2">
              This page was translated by AI.{' '}
              <a href={suggestForWords(page)} className={LINK}>
                Suggest a better translation
              </a>
            </p>
          )}
        </div>
        <AboutUs />
      </footer>
      <CompareBar />
      <CountQuestion />
    </div>
  );
}
