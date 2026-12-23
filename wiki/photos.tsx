import { Camera } from 'lucide-react';
import { useState } from 'react';
import { Caption } from './rich-text';
import { LINK } from './shell';
import type { SportId } from './sports';

export interface Photo {
  src: string;
  /** Whose it is, where that is known. */
  from?: string | undefined;
  /** What it shows. */
  description?: string | undefined;
  /** Where it was found. */
  page?: string | undefined;
  /** The sport in it, where it shows one. */
  sport?: SportId | undefined;
}

interface PhotosProps {
  photos: readonly Photo[];
  /** More than this many wait behind a button. */
  most?: number;
  /** The form's address, for more of the same. */
  add?: string | undefined;
}

/** The way to send photos, to the form at `href`. */
export function AddPhotos({ href, className = 'mt-3' }: { href: string; className?: string }) {
  return (
    <a href={href} className={`${LINK} flex min-h-11 w-fit items-center gap-2 ${className}`}>
      <Camera aria-hidden="true" className="h-5 w-5" />
      Add photos
    </a>
  );
}

/** Photos side by side, each with whose it is. One opens large when it is tapped. */
export function Photos({ photos, most = Number.POSITIVE_INFINITY, add }: PhotosProps) {
  const [all, setAll] = useState(false);
  const shown = all ? photos : photos.slice(0, most);
  return (
    <>
      <ul
        className={`mt-4 grid gap-x-3 gap-y-4 sm:gap-x-4 ${photos.length > 1 ? 'grid-cols-2' : 'max-w-[34rem]'}`}
      >
        {shown.map(({ src, from, description, page }, n) => (
          <li key={src}>
            <a
              href={src}
              aria-label={`${description ?? `Photo ${n + 1}${from ? ` from ${from}` : ''}`}, larger`}
            >
              <img
                src={src}
                alt=""
                loading="lazy"
                className={`w-full rounded-2xl bg-tint object-cover object-[50%_30%] sm:h-60 ${photos.length > 1 ? 'h-36' : 'h-52'}`}
              />
            </a>
            <p className="mt-1.5 text-[0.8125rem] text-ink2 sm:text-[0.9375rem] [overflow-wrap:anywhere]">
              <Caption description={description} credit={from} page={page} />
            </p>
          </li>
        ))}
      </ul>
      {shown.length < photos.length && (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${LINK} mt-3 block min-h-11`}
        >
          {photos.length - shown.length === 1
            ? 'One more photo'
            : `${photos.length - shown.length} more photos`}
        </button>
      )}
      {add && <AddPhotos href={add} />}
    </>
  );
}
