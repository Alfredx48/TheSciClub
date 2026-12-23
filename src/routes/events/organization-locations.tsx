import { ORGANIZATION_HEADING } from '@/routes/events/organization-heading';
import { PlaceContact } from '@/routes/events/place-contact';
import type { OrganizationPlace } from '@/types/domain';

/**
 * Where an organization is, with who to contact there. One place with nothing
 * to say of it is left out: its address is under Contact.
 */
export function OrganizationLocations({ places }: { places: readonly OrganizationPlace[] }) {
  if (places.length < 2 && places.every((place) => !place.note && !place.url)) return null;
  return (
    <section aria-labelledby="org-locations-heading">
      <h2 id="org-locations-heading" className={ORGANIZATION_HEADING}>
        Locations
      </h2>
      <ul className="rounded-[14px] border border-line bg-paper px-3.5">
        {places.map((place) => {
          const town = [place.city, place.state].filter(Boolean).join(', ');
          const where = [place.address, town].filter(Boolean).join(', ');
          return (
            <li key={place.id} className="border-line border-b py-3 last:border-b-0">
              <h3 className="font-bold text-[0.9375rem] text-ink">{place.label ?? town}</h3>
              {place.address ? (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block py-1 text-[0.875rem] text-ink underline decoration-1 underline-offset-2"
                >
                  {where}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : place.label ? (
                <p className="text-[0.875rem] text-ink2">{town}</p>
              ) : null}
              <PlaceContact place={place} heading={false} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
