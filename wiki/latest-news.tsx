import { useCallback, useState } from 'react';
import { translate } from './languages/words';
import type { Posts } from './news';
import { LINK } from './shell';

/** A network's own frame. It is asked for only when the visitor comes near it. */
function Feed({ network, link, frame, name }: Posts & { name: string }) {
  // Facebook's frame keeps the width it is first given, so it waits until that is known.
  const [width, setWidth] = useState(0);
  const measure = useCallback((box: HTMLDivElement | null) => {
    if (box) setWidth(box.clientWidth);
  }, []);
  const { src, height } = frame(width);
  return (
    <div ref={measure} className="min-w-0">
      {width > 0 && (
        <iframe
          src={src}
          title={translate(`${network} posts of ${name}`)}
          loading="lazy"
          allow="encrypted-media"
          style={{ height }}
          className="w-full rounded-2xl border border-line bg-white"
        />
      )}
      <a href={link} className={`${LINK} mt-1 inline-flex min-h-11 items-center`}>
        Their {network} page
      </a>
    </div>
  );
}

/** The organization's own latest posts, beside its page, or at its end on a phone. */
export function LatestNews({ posts, name }: { posts: readonly Posts[]; name: string }) {
  if (posts.length === 0) return null;
  return (
    <section id="news" className="mt-2">
      <h2 className="font-bold font-display text-[1.375rem]">Latest news</h2>
      <p className="mt-1 text-ink2">
        {posts.map(({ network }) => network).join(' and ')} can see that you visit this page.
      </p>
      <div className="mt-3 grid gap-4">
        {posts.map((one) => (
          <Feed key={one.network} name={name} {...one} />
        ))}
      </div>
    </section>
  );
}
