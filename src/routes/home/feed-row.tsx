import { type ReactNode, useEffect, useRef, useState } from 'react';
import { MediaReady } from '@/lib/media-ready';

export function FeedRow({ eager, children }: { eager: boolean; children: ReactNode }) {
  const row = useRef<HTMLLIElement>(null);
  const [near, setNear] = useState(false);
  const ready = eager || near || typeof IntersectionObserver === 'undefined';
  useEffect(() => {
    const node = row.current;
    if (!node || ready) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '480px 0px' },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [ready]);
  return (
    <li
      ref={row}
      className="mb-[11px]"
      onFocusCapture={() => {
        setNear(true);
      }}
    >
      <MediaReady.Provider value={ready}>{children}</MediaReady.Provider>
    </li>
  );
}
