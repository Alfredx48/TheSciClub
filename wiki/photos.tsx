import { onOldWiki } from './old-wiki';
import { Caption } from './rich-text';

export interface Photo {
  src: string;
  /** Whose it is, where that is known. */
  from?: string | undefined;
  /** What it shows. */
  description?: string | undefined;
  /** Where it was found. */
  page?: string | undefined;
}

/** Photos side by side, each with whose it is. One opens large when it is tapped. */
export function Photos({ photos }: { photos: readonly Photo[] }) {
  return (
    <ul
      className={`mt-4 grid gap-x-3 gap-y-4 sm:gap-x-4 ${photos.length > 1 ? 'grid-cols-2' : 'max-w-[34rem]'}`}
    >
      {photos.map(({ src, from, description, page }, n) => (
        <li key={src}>
          <a
            href={onOldWiki(src)}
            aria-label={`${description ?? `Photo ${n + 1}${from ? ` from ${from}` : ''}`}, larger`}
          >
            <img
              src={onOldWiki(src)}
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
  );
}
