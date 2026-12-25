import { useEffect } from 'react';
import { useNearScreen } from '@/lib/near-screen';

// Key by the number shown so each new page observes its own end.
// The button also works from the keyboard and without IntersectionObserver.
export function MoreRows({ more, children }: { more: () => void; children: string }) {
  const [ref, near] = useNearScreen();
  useEffect(() => {
    if (near) more();
  }, [more, near]);
  return (
    <button type="button" data-more-rows="" className="w-full py-4" ref={ref} onClick={more}>
      {children}
    </button>
  );
}
