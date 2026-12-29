import { Camera } from 'lucide-react';
import { useState } from 'react';
import type { PagePhoto } from '@/lib/organization-page';
import { ORGANIZATION_LINK } from '@/routes/events/organization-heading';
import { safeHref } from '@/routes/events/rich-text';

const OUTSIDE = { target: '_blank', rel: 'noopener noreferrer' } as const;

/** Whose photo it is, with a link to where it was found. */
export function PhotoCredit({ photo }: { photo: PagePhoto }) {
  const href = safeHref(photo.page ?? null);
  if (!photo.from) return null;
  return href ? (
    <a href={href} {...OUTSIDE} className="underline underline-offset-2">
      Photo: {photo.from}
    </a>
  ) : (
    <>Photo: {photo.from}</>
  );
}

/** The wiki's form, for photos of this. */
export function AddPhotos({ form, sport }: { form: string | undefined; sport?: string }) {
  if (!form) return null;
  return (
    <a
      href={`${form}${sport ? `&sport=${sport}` : ''}#photos`}
      {...OUTSIDE}
      className={`${ORGANIZATION_LINK} mt-3 flex min-h-11 w-fit items-center gap-2`}
    >
      <Camera aria-hidden="true" className="h-5 w-5" />
      Add photos
    </a>
  );
}

/** Photos side by side, each with whose it is. One opens large when it is tapped. */
export function PagePhotos({ photos, most }: { photos: readonly PagePhoto[]; most: number }) {
  const [all, setAll] = useState(false);
  if (photos.length === 0) return null;
  const shown = all ? photos : photos.slice(0, most);
  return (
    <>
      <ul className={`mt-4 grid gap-x-3 gap-y-4 ${photos.length > 1 ? 'grid-cols-2' : ''}`}>
        {shown.map((photo, n) => (
          <li key={photo.src} className="min-w-0">
            <a
              href={photo.src}
              {...OUTSIDE}
              aria-label={`${photo.description ?? `Photo ${n + 1}`}, larger`}
            >
              <img
                src={photo.src}
                alt=""
                loading="lazy"
                decoding="async"
                className={`w-full rounded-2xl bg-tint object-cover object-[50%_30%] sm:h-60 ${photos.length > 1 ? 'h-36' : 'h-52'}`}
              />
            </a>
            <p className="mt-1.5 text-[0.8125rem] text-ink2 [overflow-wrap:anywhere]">
              {photo.description ? <span className="block">{photo.description}</span> : null}
              <PhotoCredit photo={photo} />
            </p>
          </li>
        ))}
      </ul>
      {shown.length < photos.length ? (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${ORGANIZATION_LINK} mt-3 block min-h-11`}
        >
          {photos.length - shown.length === 1
            ? 'One more photo'
            : `${photos.length - shown.length} more photos`}
        </button>
      ) : null}
    </>
  );
}
