import { useCallback, useState, useSyncExternalStore } from 'react';
import { translate } from './languages/words';
import type { Posts } from './news';
import { HEADING, LINK } from './shell';

const KEY = 'wiki-show-posts';
const listeners = new Set<() => void>();

function read(network: string): boolean {
  try {
    return localStorage.getItem(`${KEY}-${network}`) === '1';
  } catch {
    return false;
  }
}

/** Whether this visitor asked for a network's posts, here or on an earlier page. */
function useAsked(network: string): [boolean, () => void] {
  const [here, setHere] = useState(false);
  const before = useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    () => read(network),
    () => false,
  );
  return [
    here || before,
    () => {
      setHere(true);
      try {
        localStorage.setItem(`${KEY}-${network}`, '1');
      } catch {
        // Asked again on the next page.
      }
      for (const changed of listeners) changed();
    },
  ];
}

/** Nothing is asked of Facebook or Instagram, which follow their visitors, until somebody wants it. */
function Feed({ network, link, frame, name }: Posts & { name: string }) {
  const [asked, ask] = useAsked(network);
  const [width, setWidth] = useState(0);
  const measure = useCallback((box: HTMLDivElement | null) => {
    if (box) setWidth(box.clientWidth);
  }, []);
  const { src, height } = frame(width);
  return (
    <div ref={measure} className="min-w-0">
      {asked ? (
        width > 0 && (
          <iframe
            src={src}
            title={translate(`${network} posts of ${name}`)}
            loading="lazy"
            allow="encrypted-media"
            style={{ height }}
            className="w-full rounded-2xl border border-line bg-white"
          />
        )
      ) : (
        <button
          type="button"
          onClick={ask}
          className="flex min-h-24 w-full items-center justify-center rounded-2xl border-2 border-navy bg-paper px-5 font-bold text-[1.0625rem] hover:bg-tint"
        >
          Show {network} posts
        </button>
      )}
      <a href={link} className={`${LINK} mt-1 inline-flex min-h-11 items-center`}>
        Their {network} page
      </a>
    </div>
  );
}

/** The organization's own latest posts. */
export function LatestNews({ posts, name }: { posts: readonly Posts[]; name: string }) {
  if (posts.length === 0) return null;
  return (
    <section id="news">
      <h2 className={HEADING}>Latest news</h2>
      <p className="mt-1 text-ink2">
        Facebook and Instagram can see that you open their posts here.
      </p>
      <div className="mt-4 grid items-start gap-4 sm:grid-cols-2">
        {posts.map((one) => (
          <Feed key={one.network} name={name} {...one} />
        ))}
      </div>
    </section>
  );
}
