import { Play } from 'lucide-react';
import { useState } from 'react';
import { LINK } from './shell';

/** Where a video plays inside a page, without a cookie before it is asked for. */
export function playerOf(url: string): string | null {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return null;
  }
  const host = at.hostname.replace(/^(www|m)\./, '');
  const id =
    host === 'youtu.be'
      ? at.pathname.slice(1)
      : host === 'youtube.com' && at.pathname === '/watch'
        ? at.searchParams.get('v')
        : null;
  if (id && /^[\w-]{6,20}$/.test(id))
    return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`;
  const vimeo = host === 'vimeo.com' ? /^\/(\d+)$/.exec(at.pathname)?.[1] : null;
  return vimeo ? `https://player.vimeo.com/video/${vimeo}?autoplay=1&dnt=1` : null;
}

const siteOf = (url: string) =>
  /youtu\.?be/.test(url)
    ? 'YouTube'
    : url.includes('vimeo.com')
      ? 'Vimeo'
      : url.replace(/^https?:\/\/(www\.)?|\/.*$/g, '');

export interface VideoLink {
  title: string;
  by?: string;
  url: string;
  about?: string;
  /** The page it was found on, where that is another one. */
  page?: string;
  /** Its still picture, our own copy. */
  poster?: string;
}

/** Nothing is asked of the video's site until it is played. */
function Video({ title, by, url, about, page, poster }: VideoLink) {
  const [on, setOn] = useState(false);
  const player = playerOf(url);
  const frame =
    'relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl bg-navy text-white';
  const sign = (
    <>
      {poster && (
        <img
          src={poster}
          alt=""
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <span className="relative grid h-16 w-16 place-items-center rounded-full bg-gold text-on-gold">
        <Play aria-hidden="true" className="h-7 w-7 translate-x-0.5" />
      </span>
    </>
  );
  return (
    <li>
      {on && player ? (
        <iframe
          src={player}
          title={title}
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          className={frame}
        />
      ) : player ? (
        <button
          type="button"
          aria-label={`Play: ${title}`}
          onClick={() => {
            setOn(true);
          }}
          className={frame}
        >
          {sign}
        </button>
      ) : (
        <a href={url} aria-label={`Watch: ${title}`} className={frame}>
          {sign}
        </a>
      )}
      <p className="mt-2 font-bold leading-snug">
        <a href={url} className="hover:underline">
          {title}
        </a>
      </p>
      <p className="text-[0.9375rem] text-ink2">
        Video:{' '}
        <a href={url} className="underline underline-offset-2">
          {[by, siteOf(url)].filter(Boolean).join(' on ')}
        </a>
        {page && (
          <>
            , found on{' '}
            <a href={page} className="underline underline-offset-2">
              {siteOf(page)}
            </a>
          </>
        )}
      </p>
      {about && <p>{about}</p>}
    </li>
  );
}

const AT_FIRST = 3;

export function Videos({ videos }: { videos: readonly VideoLink[] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="mt-5 grid gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
        {videos.slice(0, all ? undefined : AT_FIRST).map((video) => (
          <Video key={video.url} {...video} />
        ))}
      </ul>
      {!all && videos.length > AT_FIRST && (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${LINK} mt-5 min-h-11`}
        >
          {videos.length === AT_FIRST + 1
            ? 'One more video'
            : `${videos.length - AT_FIRST} more videos`}
        </button>
      )}
    </>
  );
}
