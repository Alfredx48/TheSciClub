import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { type SignedBucket, useAttachmentUrls, useSmallCopies } from '@/lib/chat/attachments';
import { debugMediaLoaded, debugMediaShown } from '@/lib/debug-log';
import { isVideoPath } from '@/lib/gif-video';
import { useNearScreen } from '@/lib/near-screen';
import { isNative } from '@/lib/standalone';
import { LocalPhotos } from '@/routes/chat/local-photos';

const PhotoViewer = lazy(() =>
  import('@/components/photo-viewer').then((m) => ({ default: m.PhotoViewer })),
);

/**
 * The photographs on a message or a post, opened in PhotoViewer (src/components/photo-viewer.tsx).
 *
 * One photo at its own shape (max 20rem tall); two to four as squares. More than four (the owner,
 * 2026-11-22, who took the limit of four away): the first four tiles, the last saying how many more,
 * and the viewer steps through them all. The viewer shows the stored
 * 1,600px copy, enough to read a label or see a wound. Only Home passes `fill` (fixed-width cards);
 * a bubble fits what it holds. No tile background (owner, 2026-09-23): it letterboxed photos.
 *
 * Alt text is "Photograph N of M from <name>"; the message is the description, since nobody is
 * asked to describe a photo on the way in. A path the reader's token cannot sign (refused or
 * deleted) is not drawn, rather than a tile claiming a photo the reader cannot see. One not yet
 * uploaded ("local:…", the reply box's Preview) is drawn from its file (LocalPhotos).
 */
/** Tiles drawn at most; the rest are in the viewer. */
const TILES = 4;

/**
 * How tall photographs may be on Home, so the next post's headline shows under a card
 * (2026-12-30): one or two photographs, or each of two rows, about the same in all.
 */
const FILL_HEIGHT = {
  row: 'max-h-[12rem] min-[30rem]:max-h-[18rem]',
  half: 'max-h-[5.8rem] min-[30rem]:max-h-[8.8rem] md:max-h-[10.8rem]',
};

export function AttachmentGrid({
  paths,
  from,
  fill = false,
  onOpen,
  openLabel,
  eager,
  bucket,
}: {
  paths: readonly string[];
  from: string;
  /** Fills the width, cropped, and no taller than `FILL_HEIGHT`. Home's cards only. */
  fill?: boolean;
  /** Home opens the containing topic; Chat keeps the full-picture viewer. */
  onOpen?: (() => void) | undefined;
  openLabel?: string | undefined;
  /**
   * When the photographs load (the owner, 2026-11-22: "I don't like that they lazy load in"):
   * `first` at once, ahead of the rest; `near` before they are scrolled to (near-screen.ts);
   * otherwise as the browser's lazy loading finds them.
   */
  eager?: 'first' | 'near' | undefined;
  /** An event's pictures are in the photos bucket; a post's in the chat's. */
  bucket?: SignedBucket;
}) {
  const [grid, near] = useNearScreen();
  const loadNow = eager === 'first' || (eager === 'near' && near);
  // Tiles draw the small copy; the viewer opens the photograph.
  const local = useContext(LocalPhotos);
  // The store app keeps each tile on the phone once it is near the screen, not before: a long
  // chat would otherwise download every photograph in it (src/lib/phone-pictures.ts).
  const native = isNative();
  const keep = !native || eager === 'first' || near || typeof IntersectionObserver === 'undefined';
  // Watched for the store app always, and on the website only where it loads ahead.
  const watch = native || eager === 'near' ? grid : undefined;
  const stored = useSmallCopies(
    paths.filter((path) => !path.startsWith('local:')),
    bucket,
    { keep },
  );
  const small = new Map(stored.small);
  for (const path of paths) {
    const url = path.startsWith('local:') ? local(path) : undefined;
    if (url) small.set(path, url);
  }
  const [open, setOpen] = useState<number | null>(null);
  const [paused, setPaused] = useState<ReadonlySet<string>>(() => new Set());
  // The opening tile, for focus on close. Held from the click, not `document.activeElement`:
  // Safari does not focus a clicked button.
  const opener = useRef<HTMLButtonElement | null>(null);
  const shown = paths.filter((path) => small.has(path));
  // Sign the full photograph only when the viewer opens, not while drawing tiles.
  const openedPath = open !== null ? shown[open] : undefined;
  const full = useAttachmentUrls(
    openedPath && !openedPath.startsWith('local:') ? [openedPath] : [],
    bucket,
  );

  // Watched while nothing is drawn yet, so the store app learns when to fetch the tiles.
  if (shown.length === 0) return keep ? null : <div ref={watch} />;
  const single = shown.length === 1;
  const tiles = shown.slice(0, TILES);
  const more = shown.length - tiles.length;

  return (
    <>
      <div ref={watch} className={`mt-2 grid gap-1.5 ${single ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {tiles.map((path, index) => (
          <button
            key={path}
            type="button"
            onClick={(event) => {
              if (onOpen) {
                onOpen();
                return;
              }
              if (isVideoPath(path)) {
                // A GIF is not opened: a tap stops it, and another starts it (WCAG 2.2.2).
                setPaused((now) => toggled(now, path));
                return;
              }
              opener.current = event.currentTarget;
              setOpen(index);
            }}
            aria-label={`${isVideoPath(path) ? 'GIF' : 'Photograph'} ${index + 1} of ${shown.length} from ${from}${
              more > 0 && index === tiles.length - 1 ? `, and ${more} more` : ''
            }. ${openLabel ?? (isVideoPath(path) ? (stillNow(paused.has(path)) ? 'Play it.' : 'Pause it.') : 'Open it.')}`}
            className={`${more > 0 && index === tiles.length - 1 ? 'relative ' : ''}block overflow-hidden rounded-[10px] ${
              fill ? filledTile(shown.length) : single ? 'w-fit max-w-full' : 'aspect-square'
            }`}
          >
            {isVideoPath(path) ? (
              <GifTile
                path={path}
                poster={small.get(path) ?? ''}
                bucket={bucket}
                load={loadNow}
                paused={paused.has(path)}
                fill={fill || !single}
              />
            ) : (
              <img
                src={small.get(path)}
                alt=""
                ref={debugMediaShown}
                onLoad={(event) => {
                  debugMediaLoaded('photo', fileOf(path), event.currentTarget, true);
                }}
                onError={(event) => {
                  debugMediaLoaded('photo', fileOf(path), event.currentTarget, false);
                }}
                loading={loadNow ? 'eager' : 'lazy'}
                fetchPriority={eager === 'first' ? 'high' : eager === 'near' ? 'low' : undefined}
                className={
                  single && !fill
                    ? 'block h-auto max-h-[20rem] w-auto max-w-full'
                    : 'block h-full w-full object-cover'
                }
              />
            )}
            {more > 0 && index === tiles.length - 1 ? (
              <span
                aria-hidden="true"
                className="absolute inset-0 grid place-items-center bg-black/55 font-bold font-head text-[2rem] text-white"
              >
                +{more}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {open !== null && openedPath ? (
        <Suspense fallback={null}>
          <PhotoViewer
            url={full.get(openedPath) ?? stored.full.get(openedPath) ?? small.get(openedPath) ?? ''}
            label={`Photograph ${open + 1} of ${shown.length} from ${from}`}
            title={`Photographs from ${from}`}
            index={open}
            count={shown.length}
            onStep={(to) => {
              setOpen(to);
            }}
            onClose={() => {
              setOpen(null);
              opener.current?.focus();
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/** A tile's shape on Home, by how many photographs the post has. */
function filledTile(count: number): string {
  if (count === 1) return `aspect-[400/260] w-full ${FILL_HEIGHT.row}`;
  if (count === 2) return `aspect-square w-full ${FILL_HEIGHT.row}`;
  return `aspect-[400/260] w-full ${FILL_HEIGHT.half}`;
}

/** A stored path's file name, for debug mode. */
function fileOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function toggled(set: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(path)) next.add(path);
  return next;
}

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Whether a GIF stands still: tapped to stop, or, where motion is reduced, not tapped to play. */
const stillNow = (tapped: boolean) => (reducedMotion() ? !tapped : tapped);

/**
 * A GIF, stored as a silent MP4 (src/lib/gif-video.ts). Its first frame shows until the video is
 * near; it plays only while on screen, and not at all where motion is reduced until tapped.
 */
function GifTile({
  path,
  poster,
  bucket,
  load,
  paused,
  fill,
}: {
  path: string;
  poster: string;
  bucket: SignedBucket | undefined;
  load: boolean;
  /** Tapped to stop; where motion is reduced, the opposite: tapped to play. */
  paused: boolean;
  fill: boolean;
}) {
  const [near, setNear] = useState(load);
  const [visible, setVisible] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  const urls = useAttachmentUrls(near ? [path] : [], bucket);
  const src = urls.get(path);
  const still = stillNow(paused);

  useEffect(() => {
    const element = video.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.isIntersecting) setNear(true);
        setVisible(entry.intersectionRatio > 0.25);
      },
      { threshold: [0, 0.25, 0.5] },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const element = video.current;
    if (!element || !src) return;
    if (visible && !still) {
      // Refused in Low Power Mode on an iPhone: the first frame stays, and a tap tries again.
      element.play().catch(() => undefined);
    } else {
      element.pause();
    }
  }, [visible, still, src]);

  return (
    <span className="relative block">
      <video
        ref={video}
        src={src}
        poster={poster || undefined}
        muted
        loop
        playsInline
        preload={near ? 'auto' : 'none'}
        disablePictureInPicture
        className={
          fill ? 'block h-full w-full object-cover' : 'block h-auto max-h-[20rem] w-auto max-w-full'
        }
      />
      <span
        aria-hidden="true"
        className="absolute bottom-1.5 left-1.5 rounded-md bg-black/65 px-1.5 py-0.5 font-bold text-[0.6875rem] text-white"
      >
        {still ? 'GIF ▶' : 'GIF'}
      </span>
    </span>
  );
}
