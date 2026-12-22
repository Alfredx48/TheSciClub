import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { type Page, pageInAddress, putInAddress } from './address';
import { today } from './dates';
import { FunderPage } from './funder-page';
import { funderOf, isNeed } from './grants';
import { GrantsPage } from './grants-page';
import { LandingPage } from './landing-page';
import { type Open, OpenContext, Shell } from './shell';
import { SportPage } from './sport-page';
import { isSport, sportName } from './sports';

/** A page, and the part of it to begin at. A new one each time, so that each is gone to. */
interface Shown {
  page: Page;
  part?: string | undefined;
  /** Come back to with the browser's own button, which knows how far down it was. */
  back?: boolean;
}

/** What a page's address asks for, and what it is called. */
function pageFor(page: Page, day: string) {
  const [kind, value = ''] = page.split('=');
  if (kind === 'sport' && isSport(value))
    return { title: sportName(value), body: <SportPage key={value} sport={value} day={day} /> };
  if (kind === 'grants') {
    const need = isNeed(value) ? value : null;
    return { title: 'Grant guide', body: <GrantsPage day={day} need={need} /> };
  }
  const funder = funderOf(value);
  if (funder)
    return {
      title: `${funder.name} grants`,
      body: <FunderPage key={value} funder={funder} day={day} />,
    };
  return { title: null, body: <LandingPage day={day} /> };
}

export function App() {
  const [shown, setShown] = useState<Shown>(() => ({
    page: pageInAddress(),
    part: window.location.hash,
    back: !window.location.hash,
  }));
  const [day] = useState(() => today());
  const { title, body } = pageFor(shown.page, day);

  const open = useCallback<Open>((page, part) => {
    putInAddress(page, part);
    setShown({ page, part });
  }, []);

  useEffect(() => {
    const onBack = () => {
      setShown({ page: pageInAddress(), back: true });
    };
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
    };
  }, []);

  useLayoutEffect(() => {
    document.title = title
      ? `${title}: Able Bodied Wiki`
      : 'Able Bodied Wiki: find adaptive sports near you';
    if (shown.back) return;
    const part = shown.part ? document.getElementById(shown.part.slice(1)) : null;
    if (part) part.scrollIntoView();
    else window.scrollTo({ top: 0, behavior: 'instant' });
  }, [shown, title]);

  return (
    <OpenContext value={open}>
      <Shell>{body}</Shell>
    </OpenContext>
  );
}
