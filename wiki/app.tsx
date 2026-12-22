import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { putInAddress, sportInAddress } from './address';
import { today } from './dates';
import { LandingPage } from './landing-page';
import { type Open, OpenContext, Shell } from './shell';
import { SportPage } from './sport-page';
import { type SportId, sportName } from './sports';

/** A page, and the part of it to begin at. A new one each time, so that each is gone to. */
interface Shown {
  sport: SportId | null;
  part?: string | undefined;
  /** Come back to with the browser's own button, which knows how far down it was. */
  back?: boolean;
}

const FRONT = 'Able Bodied Wiki: find adaptive sports near you';

/** The front page, or the page of the sport in the address. */
export function App() {
  const [shown, setShown] = useState<Shown>(() => ({
    sport: sportInAddress(),
    part: window.location.hash,
    back: !window.location.hash,
  }));
  const [day] = useState(() => today());
  const { sport } = shown;

  const open = useCallback<Open>((next, part) => {
    putInAddress(next, part);
    setShown({ sport: next, part });
  }, []);

  useEffect(() => {
    const onBack = () => {
      setShown({ sport: sportInAddress(), back: true });
    };
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
    };
  }, []);

  useLayoutEffect(() => {
    document.title = shown.sport ? `${sportName(shown.sport)}: Able Bodied Wiki` : FRONT;
    if (shown.back) return;
    const part = shown.part ? document.getElementById(shown.part.slice(1)) : null;
    if (part) part.scrollIntoView();
    else window.scrollTo({ top: 0, behavior: 'instant' });
  }, [shown]);

  return (
    <OpenContext value={open}>
      <Shell>
        {sport ? <SportPage key={sport} sport={sport} day={day} /> : <LandingPage day={day} />}
      </Shell>
    </OpenContext>
  );
}
