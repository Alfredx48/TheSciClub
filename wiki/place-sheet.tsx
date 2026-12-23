import { ArrowRight, ChevronLeft, ChevronRight, Globe, MapPin, Phone, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { onOldWiki } from './old-wiki';
import { detailsOf } from './organization-pages';
import { type Place, townOf } from './organizations';
import { dial, directions, Note, noteOf } from './place-facts';
import { LINK, PageLink } from './shell';
import { sportName } from './sports';

const ACTION =
  'flex min-h-11 items-center gap-2 rounded-full border-2 border-emphasis px-4 font-bold text-emphasis hover:bg-tint';
/** Of a longer description, only the first sentence. */
const LONG = 200;

function shortly(about = ''): string {
  if (about.length <= LONG) return about;
  const [first = ''] = about.split(/(?<=[.!?]) (?=\p{Lu})/u);
  return first.length <= LONG ? first : '';
}

function OnePlace({ place, here }: { place: Place; here: boolean }) {
  const { organization } = place;
  const details = detailsOf(organization);
  const { address, phone, about } = details.places?.[place.id] ?? {};
  const only = organization.places.length === 1;
  const town = townOf(place);
  // The only place an organization has is where its own address is.
  const own = only ? details.address : undefined;
  const where = address ? [address, town].filter(Boolean).join(', ') : (own ?? town);
  // Its own page has the organization's number already.
  const call = phone ?? (here ? undefined : details.phone);
  const [photo] = here ? [] : (details.photos ?? []);
  const words = about ?? (here ? '' : shortly(details.about?.[0]));
  return (
    <>
      {photo && (
        <img
          src={onOldWiki(photo.src)}
          alt=""
          className="mb-3 h-36 w-full rounded-xl bg-tint object-cover object-[50%_30%]"
        />
      )}
      {!here && place.name && <p className="font-bold">{place.name}</p>}
      {/* The town alone is already the title on its own page. */}
      {where && !(here && where === town && !place.name) && <p>{where}</p>}
      {words && <p className="mt-2">{words}</p>}
      {place.programs ? (
        <ul className="mt-3 grid gap-2">
          {place.programs.map(({ name, link }) => {
            const note = noteOf(details, place, name);
            return (
              <li key={name}>
                {link ? (
                  <a href={link} className={LINK}>
                    {name}
                  </a>
                ) : (
                  <span className="font-bold">{name}</span>
                )}
                {note && <Note>{note}</Note>}
              </li>
            );
          })}
        </ul>
      ) : (
        !here && <p className="mt-2 text-ink2">{place.sports.map(sportName).join(', ')}</p>
      )}
      {/* Always on the screen, however long the rest is. */}
      <div className="sticky bottom-0 -mx-5 mt-4 flex flex-wrap gap-2 border-line border-t bg-paper px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {!here && (
          <PageLink
            page={`org=${organization.slug}`}
            className="flex min-h-11 items-center gap-2 rounded-full bg-gold px-5 font-bold text-on-gold hover:bg-gold-hi"
          >
            See their page
            <ArrowRight aria-hidden="true" className="h-4.5 w-4.5" />
          </PageLink>
        )}
        <a
          href={directions(address || own ? where : [place.name, town].filter(Boolean).join(', '))}
          className={ACTION}
        >
          <MapPin aria-hidden="true" className="h-4.5 w-4.5" />
          Directions
        </a>
        {call && (
          <a href={dial(call)} className={ACTION}>
            <Phone aria-hidden="true" className="h-4.5 w-4.5" />
            Call
          </a>
        )}
        {!here && organization.website && (
          <a href={organization.website} className={ACTION}>
            <Globe aria-hidden="true" className="h-4.5 w-4.5" />
            Website
          </a>
        )}
      </div>
    </>
  );
}

interface Props {
  /** What is at the pin that was tapped, or everything at one address. */
  places: readonly Place[];
  /** On the organization's own page, which says the rest. */
  here?: boolean;
  onClose: () => void;
}

/** What is at a pin, over the page: from the foot of a phone, in the middle of a larger screen. */
export function PlaceSheet({ places, here = false, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<Place | undefined>(
    places.length === 1 ? places[0] : undefined,
  );
  useEffect(() => {
    const dialog = box.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const nameOf = (place: Place) => (here ? (place.name ?? townOf(place)) : place.organization.name);
  return (
    // Escape closes it too; the press beside it is for a pointer.
    // biome-ignore lint/a11y/useKeyWithClickEvents: a dialog has Escape and a Close button.
    <dialog
      ref={box}
      aria-labelledby="place-sheet"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === box.current) box.current.close();
      }}
      className="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-3xl bg-paper p-0 text-ink shadow-xl backdrop:bg-black/40 sm:my-auto sm:max-w-[30rem] sm:rounded-3xl"
    >
      <div className="sticky top-0 flex items-start justify-between gap-3 border-line border-b bg-paper py-2 pr-2 pl-5">
        <h2 id="place-sheet" className="py-2 font-bold text-[1.1875rem] leading-snug">
          {chosen ? nameOf(chosen) : `${places.length} at this address`}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => box.current?.close()}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint hover:bg-line"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <div className={`px-5 pt-4 ${chosen ? '' : 'pb-[max(1.25rem,env(safe-area-inset-bottom))]'}`}>
        {chosen ? (
          <>
            {places.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setChosen(undefined);
                }}
                className="mb-3 flex min-h-11 items-center gap-1 rounded-full border border-line px-4 font-bold text-emphasis hover:bg-tint"
              >
                <ChevronLeft aria-hidden="true" className="h-5 w-5" />
                All {places.length} at this address
              </button>
            )}
            <OnePlace place={chosen} here={here} />
          </>
        ) : (
          <ul className="-my-2 divide-y divide-line">
            {places.map((place) => (
              <li key={place.id}>
                <button
                  type="button"
                  onClick={() => {
                    setChosen(place);
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left font-bold text-emphasis hover:underline"
                >
                  {nameOf(place)}
                  <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}
