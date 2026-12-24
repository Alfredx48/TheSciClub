import { ChevronLeft, ChevronRight, MapPin, Phone } from 'lucide-react';
import { useState } from 'react';
import { detailsOf } from './organization-pages';
import { type Place, townOf } from './organizations';
import { dial, directions, Note, noteOf } from './place-facts';
import { Sheet } from './sheet';
import { LINK } from './shell';

const ACTION =
  'flex min-h-11 items-center gap-2 rounded-full border-2 border-emphasis px-4 font-bold text-emphasis hover:bg-tint';
function OnePlace({ place }: { place: Place }) {
  const { organization } = place;
  const details = detailsOf(organization);
  const { address, phone, about } = details.places?.[place.id] ?? {};
  const only = organization.places.length === 1;
  const town = townOf(place);
  // The only place an organization has is where its own address is.
  const own = only ? details.address : undefined;
  const street = address ?? place.street;
  const where = street ? [street, town].filter(Boolean).join(', ') : (own ?? town);
  return (
    <>
      {/* The town alone is already the title. */}
      {where && !(where === town && !place.name) && <p>{where}</p>}
      {about && <p className="mt-2">{about}</p>}
      {place.programs && (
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
      )}
      {/* Always on the screen, however long the rest is. */}
      <div className="sticky bottom-0 -mx-5 mt-4 flex flex-wrap gap-2 border-line border-t bg-paper px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <a
          href={directions(street || own ? where : [place.name, town].filter(Boolean).join(', '))}
          className={ACTION}
        >
          <MapPin aria-hidden="true" className="h-4.5 w-4.5" />
          Directions
        </a>
        {phone && (
          <a href={dial(phone)} className={ACTION}>
            <Phone aria-hidden="true" className="h-4.5 w-4.5" />
            Call
          </a>
        )}
      </div>
    </>
  );
}

interface Props {
  /** What is at the pin that was tapped, or everything at one address. */
  places: readonly Place[];
  onClose: () => void;
}

/** What is at a pin on an organization's own page, which says the rest. */
export function PlaceSheet({ places, onClose }: Props) {
  const [chosen, setChosen] = useState<Place | undefined>(
    places.length === 1 ? places[0] : undefined,
  );
  const nameOf = (place: Place) => place.name ?? townOf(place);
  return (
    <Sheet title={chosen ? nameOf(chosen) : `${places.length} at this address`} onClose={onClose}>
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
            <OnePlace place={chosen} />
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
    </Sheet>
  );
}
