import type { Details } from './organization-pages';
import type { Place } from './organizations';

export const dial = (phone: string) => `tel:${phone.replaceAll(/(?!^\+)\D/g, '')}`;
export const directions = (words: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(words)}`;

export const PHONE = /(\d{3}-\d{3}-\d{4})/;

/** A note, whose phone numbers can be called. */
export const Note = ({ children }: { children: string }) => (
  <p className="text-ink2">
    {children.split(PHONE).map((part) =>
      PHONE.test(part) ? (
        <a key={part} href={dial(part)} className="underline underline-offset-2">
          {part}
        </a>
      ) : (
        part
      ),
    )}
  </p>
);

/** When a program meets at a place, and what else to know. */
export const noteOf = (details: Details, place: Place, program: string): string | undefined =>
  details.places?.[place.id]?.notes?.[program.toLowerCase()] ??
  place.programs?.find(({ name }) => name === program)?.note;
