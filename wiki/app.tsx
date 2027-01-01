import {
  lazy,
  type ReactNode,
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { type Page, pageInAddress, putInAddress } from './address';
import { bring } from './bring';
import { CampPage } from './camp-page';
import { campOf } from './camps';
import { CampsPage } from './camps-page';
import { today } from './dates';
import { EquipmentPage } from './equipment-page';
import { FunderPage } from './funder-page';
import { gameOf } from './games';
import { funderOf, isNeed } from './grants';
import { GrantsPage } from './grants-page';
import { itemName, typeNamed } from './guides';
import { handcycleOf, isStyle, styleOf } from './handcycles';
import { organizationOf } from './known';
import { LandingPage } from './landing-page';
import { wordsFor } from './languages/load';
import { translate } from './languages/words';
import { MakersPage } from './makers-page';
import { makerOf } from './organization';
import { startRemembering } from './remembered';
import {
  type Open,
  OpenContext,
  Shell,
  suggestFor,
  suggestForCamp,
  suggestForGrants,
  suggestForHandcycle,
  suggestForItem,
  WIDTH,
} from './shell';
import { SportPage } from './sport-page';
import { HANDCYCLING_ONLY, isSport, sportName } from './sports';

const WHAT = HANDCYCLING_ONLY ? 'handcycling' : 'adaptive sports';
const MAKERS_TITLE = HANDCYCLING_ONLY ? 'Handcycle makers' : 'Equipment makers';

// What these pages say is most of the wiki's words, so they come when one is opened.
const OrganizationPage = lazy(() =>
  import('./organization-page').then(({ OrganizationPage }) => ({ default: OrganizationPage })),
);

const StylePage = lazy(() =>
  import('./handcycle-pages').then(({ StylePage }) => ({ default: StylePage })),
);
const HandcyclePage = lazy(() =>
  import('./handcycle-pages').then(({ HandcyclePage }) => ({ default: HandcyclePage })),
);
const GuidePage = lazy(() =>
  import('./guide-pages').then(({ GuidePage }) => ({ default: GuidePage })),
);
const GamePage = lazy(() => import('./game-page').then(({ GamePage }) => ({ default: GamePage })));
const TypePage = lazy(() =>
  import('./guide-pages').then(({ TypePage }) => ({ default: TypePage })),
);
const ItemPage = lazy(() =>
  import('./guide-pages').then(({ ItemPage }) => ({ default: ItemPage })),
);
const MakerPage = lazy(() =>
  import('./handcycle-pages').then(({ MakerPage }) => ({ default: MakerPage })),
);

/** A page that comes when it is opened. */
const later = (page: ReactNode) => (
  <Suspense fallback={<main className={`${WIDTH} min-h-dvh py-8 text-ink2`}>Loading…</main>}>
    {page}
  </Suspense>
);

/** A page, and the part of it to begin at. A new one each time, so that each is gone to. */
interface Shown {
  page: Page;
  part?: string | undefined;
  /** Come back to with the browser's own button, which knows how far down it was. */
  back?: boolean;
}

/** What a page's address asks for, and what it is called. */
function pageFor(
  page: Page,
  day: string,
): { title: string | null; body: ReactNode; suggest?: string } {
  const [kind, value = ''] = page.split('=');
  if (kind === 'sport' && isSport(value))
    return {
      title: sportName(value),
      body:
        value === 'cycling' ? (
          <SportPage key={value} sport={value} day={day} />
        ) : (
          later(<GuidePage key={value} sport={value} day={day} />)
        ),
    };
  const game = kind === 'sport' && gameOf(value);
  if (game)
    return {
      title: game.name,
      body: later(<GamePage key={value} sport={game.sport} game={game} day={day} />),
    };
  const type = kind === 'equipment' && typeNamed(value);
  if (type)
    return {
      title: type.name,
      body: later(<TypePage key={value} sport={type.sport} type={type.id} day={day} />),
      suggest: suggestForItem(type.name),
    };
  if (kind === 'equipment') return { title: 'Sports equipment', body: <EquipmentPage /> };
  const item = kind === 'item' && itemName(value);
  if (item)
    return {
      title: item,
      body: later(<ItemPage key={value} slug={value} day={day} />),
      suggest: suggestForItem(item),
    };
  if (kind === 'map' && (isSport(value) || value === 'makers' || value === 'grants')) {
    const names = { makers: MAKERS_TITLE, grants: 'Grant organizations' };
    return {
      title: `${isSport(value) ? sportName(value) : names[value]} on the map`,
      body: <LandingPage key={value} day={day} kind={value} />,
    };
  }
  if (kind === 'grants') {
    const need = isNeed(value) ? value : null;
    return { title: 'Grant guide', body: <GrantsPage day={day} need={need} /> };
  }
  if (kind === 'camps')
    return {
      title: 'Multi-day camps',
      body: <CampsPage day={day} sport={isSport(value) ? value : null} />,
    };
  if (kind === 'camp') {
    const camp = campOf(value);
    if (camp)
      return {
        title: camp.name,
        body: <CampPage key={value} camp={camp} day={day} />,
        suggest: suggestForCamp(camp.id),
      };
  }
  if (kind === 'org') {
    const organization = organizationOf(value);
    if (organization)
      return {
        title: organization.name,
        body: later(<OrganizationPage key={value} organization={organization} day={day} />),
        suggest: suggestFor(organization),
      };
  }
  if (kind === 'handcycles' && isStyle(value)) {
    const style = styleOf(value);
    return {
      title: `${style.name} handcycles`,
      body: later(<StylePage key={value} style={style} />),
    };
  }
  if (kind === 'handcycle') {
    const handcycle = handcycleOf(value);
    if (handcycle)
      return {
        title: handcycle.name,
        body: later(<HandcyclePage key={value} handcycle={handcycle} />),
        suggest: suggestForHandcycle(handcycle),
      };
  }
  if (kind === 'makers') return { title: MAKERS_TITLE, body: <MakersPage /> };
  if (kind === 'maker') {
    const maker = makerOf(value);
    if (maker) return { title: maker.name, body: later(<MakerPage key={value} maker={maker} />) };
  }
  const funder = funderOf(value);
  if (funder)
    return {
      title: `${funder.name} grants`,
      body: <FunderPage key={value} funder={funder} day={day} />,
      suggest: suggestForGrants(funder.id),
    };
  return { title: null, body: <LandingPage day={day} kind={null} /> };
}

export const titleOf = (page: Page, day: string): string => {
  const { title } = pageFor(page, day);
  return title
    ? `${translate(title)}${translate(': Able Bodied Wiki')}`
    : translate(`Able Bodied Wiki: find ${WHAT} near you`);
};

interface AppProps {
  page: Page;
  part?: string;
  /** The day the page was written, so that it starts out as it was written. */
  written: string;
}

export function App({ page, part = '', written }: AppProps) {
  const [shown, setShown] = useState<Shown>({ page, part, back: !part });
  const [day, setDay] = useState(written);
  useEffect(() => {
    // Not at once: what is still on its way would be taken off the screen.
    startTransition(() => {
      setDay(today());
    });
    startRemembering();
  }, []);
  const { body, suggest } = pageFor(shown.page, day);
  const title = titleOf(shown.page, day);

  // An organization's page, and in another language a page's words, come first. Only the page asked for last is shown.
  const asked = useRef(0);
  const show = useCallback((next: Shown) => {
    asked.current += 1;
    const turn = asked.current;
    const words = wordsFor(next.page);
    const organization = bring(next.page);
    if (!words && !organization) {
      setShown(next);
      return;
    }
    Promise.all([words, organization]).then(
      () => {
        if (turn === asked.current) setShown(next);
      },
      () => {
        // The address is already the new one, whose HTML has it all.
        if (turn === asked.current) window.location.reload();
      },
    );
  }, []);
  const open = useCallback<Open>(
    (page, part) => {
      putInAddress(page, part);
      show({ page, part });
    },
    [show],
  );

  useEffect(() => {
    const onBack = () => {
      show({ page: pageInAddress(), back: true });
    };
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
    };
  }, [show]);

  useLayoutEffect(() => {
    document.title = title;
    if (shown.back) return;
    const id = shown.part?.slice(1);
    const goTo = () => {
      const part = id ? document.getElementById(id) : null;
      part?.scrollIntoView();
      return part !== null;
    };
    if (goTo()) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (!id) return;
    // A page that is still on its way: its part is gone to when it is there, unless they moved on.
    const coming = new MutationObserver(() => {
      if (goTo()) stop();
    });
    const stop = () => {
      coming.disconnect();
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
    };
    coming.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('wheel', stop);
    window.addEventListener('touchstart', stop);
    window.addEventListener('keydown', stop);
    return stop;
  }, [shown, title]);

  return (
    <OpenContext value={open}>
      <Shell page={shown.page} suggest={suggest}>
        {body}
      </Shell>
    </OpenContext>
  );
}
