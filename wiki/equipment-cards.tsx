import { Camera, Zap } from 'lucide-react';
import type { Page } from './address';
import { TagNote } from './facts';
import { QuadFriendly } from './icons';
import type { Organization } from './organization';
import type { Equipment } from './organization-pages';
import { Caption } from './rich-text';
import type { SentPhoto } from './sent';
import { LINK, PageLink, suggestFor } from './shell';

/** The form for photos of the very one they have. `id` is the spreadsheet's. */
const photoForm = (organization: Organization, item: string) =>
  `${suggestFor(organization)}&item=${encodeURIComponent(item)}`;

/** Which of an organization's places have it, by name while there are few. */
function whereOf({ at = [] }: Equipment, { places }: Organization): string | undefined {
  const names = places.flatMap(({ id, name, city }) =>
    at.includes(id) ? (name ?? city ?? []) : [],
  );
  if (names.length === 0) return undefined;
  return names.length > 3
    ? `At ${names.length} of their ${places.length} places`
    : `At ${names.join(', ')}`;
}

interface OneEquipmentProps {
  item: Equipment;
  organization: Organization;
  /** Of the very one they have. */
  photo?: SentPhoto | undefined;
}

function OneEquipment({ item, organization, photo }: OneEquipmentProps) {
  const { name, about, style, eAssist, quad, picture, example, cycle, maker } = item;
  const where = whereOf(item, organization);
  const page: Page | undefined = cycle
    ? `handcycle=${cycle}`
    : maker
      ? `maker=${maker}`
      : undefined;
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-line bg-paper">
      {photo ? (
        <a href={photo.src} aria-label={`${photo.description ?? name}, larger`}>
          <img
            src={photo.src}
            alt={photo.description ?? ''}
            loading="lazy"
            className="h-40 w-full bg-tint object-cover"
          />
        </a>
      ) : picture ? (
        <div className="relative">
          <img
            src={picture}
            alt=""
            loading="lazy"
            className="h-40 w-full bg-white object-contain p-2"
          />
          <span className="absolute bottom-0 left-0 rounded-tr-lg bg-tint px-2.5 py-1 text-[0.875rem] text-ink2">
            {example ? `Example: ${example}` : 'Stock photo'}
          </span>
        </div>
      ) : (
        <p className="grid h-40 place-items-center bg-tint text-ink2">No picture yet</p>
      )}
      <a
        href={photoForm(organization, name)}
        aria-label={`Add a photo of their ${name}`}
        className="flex min-h-12 items-center justify-center gap-2 bg-navy px-3 font-bold text-white hover:underline"
      >
        <Camera aria-hidden="true" className="h-5 w-5 shrink-0" />
        Add a photo
      </a>
      <div className="flex grow flex-col p-4">
        <h3 className="font-bold text-[1.0625rem] leading-snug">
          {page ? (
            <PageLink page={page} className={LINK}>
              {name}
            </PageLink>
          ) : (
            name
          )}
        </h3>
        {(style ?? about) && <p className="mt-0.5 text-ink2">{style ?? about}</p>}
        {where && <p className="mt-0.5 text-ink2">{where}</p>}
        {photo && (
          <p className="mt-2 text-[0.9375rem] text-ink2 [overflow-wrap:anywhere]">
            <Caption {...photo} />
          </p>
        )}
        {(eAssist ?? quad) && (
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            {eAssist && (
              <li className="flex items-center gap-1.5">
                <Zap aria-hidden="true" className="h-4.5 w-4.5" />
                {eAssist === 'yes' ? 'E-assist' : 'E-assist option'}
              </li>
            )}
            {quad && (
              <li className="flex items-center gap-1.5">
                <QuadFriendly className="h-4.5 w-4.5" />
                Quad friendly
              </li>
            )}
          </ul>
        )}
      </div>
    </li>
  );
}

/** What an organization has, a card each, with a way to send a photo of the very one. */
export function EquipmentCards({
  equipment,
  organization,
  photoOf,
}: {
  equipment: readonly Equipment[];
  organization: Organization;
  photoOf: (item: Equipment) => SentPhoto | undefined;
}) {
  return (
    <>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {equipment.map((item) => (
          <OneEquipment
            key={item.name}
            item={item}
            organization={organization}
            photo={photoOf(item)}
          />
        ))}
      </ul>
      <p className="mt-3 text-ink2">
        {equipment.some((item) => item.picture && !item.example && !photoOf(item)) &&
          'Stock photos show the model. '}
        {equipment.some((item) => item.example && !photoOf(item)) &&
          'An example is one of that maker’s models, maybe not the one they have. '}
        Been there? Add a photo of the one they have.
      </p>
      <TagNote
        quad={equipment.some(({ quad }) => quad)}
        assist={equipment.some(({ eAssist }) => eAssist)}
      />
    </>
  );
}
