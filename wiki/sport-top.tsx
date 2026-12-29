import type { ReactNode } from 'react';
import { inUse, type Picture } from './guides';
import { Credit } from './rich-text';
import { SPORTS, type SportId } from './sports';

/** What a sport's page begins with: its name, a few words, and somebody at it where there is a photo. */
export function SportTop({
  sport,
  game,
  children,
}: {
  sport: SportId;
  /** One of the sports it is made of, such as wheelchair basketball. */
  game?: { name: string; photo: Picture | undefined };
  children: ReactNode;
}) {
  const { name: whole, icon: Icon } = SPORTS.find(({ id }) => id === sport) ?? SPORTS[0];
  const { name, photo } = game ?? { name: whole, photo: inUse(sport) };
  return (
    <div
      className={`mt-1 overflow-hidden rounded-3xl bg-navy text-white ${photo ? 'lg:grid lg:min-h-80 lg:grid-cols-2' : ''}`}
    >
      <div className="self-center p-6 sm:p-9">
        <div className="flex items-center gap-4">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white text-navy sm:h-16 sm:w-16">
            <Icon aria-hidden="true" className="h-8 w-8 sm:h-9 sm:w-9" />
          </span>
          <h1 className="min-w-0 hyphens-auto font-bold [overflow-wrap:anywhere] font-display text-[2rem] leading-[1.1] sm:text-[2.625rem]">
            {name}
          </h1>
        </div>
        <p className="mt-4 max-w-[42rem] text-[1.125rem]">{children}</p>
      </div>
      {photo && (
        <figure className="relative h-64 sm:h-80 lg:h-full">
          <img
            src={photo.src}
            alt={photo.alt ?? ''}
            className="absolute inset-0 h-full w-full object-cover"
          />
          {photo.from && (
            <figcaption className="absolute right-0 bottom-0 rounded-tl-xl bg-navy/85 px-3 py-1.5 text-[0.875rem]">
              <Credit from={photo.from} page={photo.page} />
            </figcaption>
          )}
        </figure>
      )}
    </div>
  );
}
