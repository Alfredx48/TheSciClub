import {
  ArrowRight,
  Camera,
  Globe,
  type LucideIcon,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Play,
} from 'lucide-react';
import { useState } from 'react';
import type { OrganizationPage, PagePlace } from '@/lib/organization-page';
import {
  ORGANIZATION_CARD,
  ORGANIZATION_HEADING,
  ORGANIZATION_LINK,
} from '@/routes/events/organization-heading';
import { OrganizationMap } from '@/routes/events/organization-map';
import { AddPhotos, PagePhotos, PhotoCredit } from '@/routes/events/organization-photos';
import {
  EquipmentCards,
  hostOf,
  Offers,
  OutsideLink,
  PageFacts,
} from '@/routes/events/organization-sports';
import { safeHref } from '@/routes/events/rich-text';

const dial = (phone: string) => `tel:${phone.replace(/(?!^\+)\D/g, '')}`;
const directions = (words: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(words)}`;

const BUTTON =
  'flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-white px-5 font-bold hover:bg-white/10';

/** The three quickest ways to reach them, in the navy at the top. */
export function ReachThem({ page: { website, phone, email } }: { page: OrganizationPage }) {
  if (!website && !phone && !email) return null;
  return (
    <div className="mt-6 flex flex-wrap gap-3">
      <OutsideLink
        link={website}
        className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-gold px-6 font-bold text-on-gold hover:bg-gold-hi"
      >
        Their website
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </OutsideLink>
      {phone ? (
        <a href={dial(phone)} className={BUTTON}>
          <Phone aria-hidden="true" className="h-4.5 w-4.5" />
          Call
        </a>
      ) : null}
      {email ? (
        <a href={`mailto:${email}`} className={BUTTON}>
          <Mail aria-hidden="true" className="h-4.5 w-4.5" />
          Email
        </a>
      ) : null}
    </div>
  );
}

/** The photo that leads the page. */
export function LeadPhoto({ page }: { page: OrganizationPage }) {
  const photo = page.photos?.[0];
  if (!photo) return null;
  return (
    <figure className="relative h-64 sm:h-80">
      <img
        src={photo.src}
        alt={photo.description ?? ''}
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover"
      />
      <figcaption className="absolute right-0 bottom-0 rounded-tl-xl bg-navy/85 px-3 py-1.5 text-[0.875rem]">
        <PhotoCredit photo={photo} />
      </figcaption>
    </figure>
  );
}

/** The photos that belong to no one sport, but the one that leads the page. */
export function OrganizationGallery({ page }: { page: OrganizationPage }) {
  const photos = (page.photos ?? []).slice(1).filter(({ sport }) => !sport);
  if (photos.length === 0) return null;
  return (
    <section aria-labelledby="org-photos-heading">
      <h2 id="org-photos-heading" className={ORGANIZATION_HEADING}>
        Photos
      </h2>
      <PagePhotos photos={photos} most={4} />
      <AddPhotos form={page.form} />
    </section>
  );
}

export function OrganizationVideos({ page: { videos = [] } }: { page: OrganizationPage }) {
  if (videos.length === 0) return null;
  return (
    <section aria-labelledby="org-videos-heading">
      <h2 id="org-videos-heading" className={ORGANIZATION_HEADING}>
        Videos
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {videos.map(({ title, url, by, poster }) => (
          <li key={url}>
            <OutsideLink link={url}>
              <span className="relative mb-1.5 flex aspect-video items-center justify-center overflow-hidden rounded-2xl bg-navy">
                {poster ? (
                  <img
                    src={poster}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                ) : null}
                <span className="relative grid h-16 w-16 place-items-center rounded-full bg-gold text-on-gold">
                  <Play aria-hidden="true" className="h-7 w-7 translate-x-0.5" />
                </span>
              </span>
              {title}
            </OutsideLink>
            {by ? <p className="text-[0.9375rem] text-ink2">{by}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What it offers whatever the sport, what it costs, and when. */
export function OrganizationGoodToKnow({ page }: { page: OrganizationPage }) {
  const { offers = [], cost, season, hours, gear } = page;
  const facts = [
    { name: 'Cost', value: cost },
    { name: 'Equipment', value: gear },
    { name: 'When', value: season },
    { name: 'Hours', value: hours?.join('\n') },
  ].flatMap(({ name, value }) => (value ? [{ name, value }] : []));
  if (offers.length === 0 && facts.length === 0) return null;
  return (
    <section aria-labelledby="org-know-heading">
      <h2 id="org-know-heading" className={ORGANIZATION_HEADING}>
        Good to know
      </h2>
      <div className={ORGANIZATION_CARD}>
        <Offers offers={offers} />
        <PageFacts facts={facts} />
      </div>
    </section>
  );
}

/** Places shown before the rest are asked for. */
const FEW = 8;

function PlaceList({ places }: { places: readonly PagePlace[] }) {
  const [all, setAll] = useState(false);
  const shown = all || places.length <= FEW + 1 ? places : places.slice(0, FEW);
  return (
    <>
      <ul className="mt-3 grid gap-x-8 gap-y-3 first:mt-0 sm:grid-cols-2">
        {shown.map(({ name, town, address, whole, phone, note }, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a town can hold two places with no name.
          <li key={at} className="flex gap-2.5">
            <MapPin aria-hidden="true" className="mt-1 h-4.5 w-4.5 shrink-0 text-ink2" />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="font-bold">{name ?? town}</p>
              {address ? (
                <p>
                  <OutsideLink
                    link={directions(whole ? address : [address, town].filter(Boolean).join(', '))}
                    className="underline underline-offset-2"
                  >
                    {address}
                    {name && town && !whole ? `, ${town}` : null}
                  </OutsideLink>
                </p>
              ) : name && town ? (
                <p>{town}</p>
              ) : null}
              {note ? <p className="whitespace-pre-line text-ink2">{note}</p> : null}
              {phone ? (
                <a href={dial(phone)} className="underline underline-offset-2">
                  {phone}
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {shown.length < places.length ? (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className={`${ORGANIZATION_LINK} mt-2 min-h-11`}
        >
          Show all {places.length} places
        </button>
      ) : null}
    </>
  );
}

/** Its programs and places, on a map, and what to read before going. */
export function OrganizationWhere({ page }: { page: OrganizationPage }) {
  const { programs = [], groups = [], places = [], links = [] } = page;
  return (
    <>
      {programs.length > 0 ? (
        <section aria-labelledby="org-programs-heading">
          <h2 id="org-programs-heading" className={ORGANIZATION_HEADING}>
            Programs
          </h2>
          <ul className={`${ORGANIZATION_CARD} divide-y divide-line py-0 text-ink`}>
            {programs.map(({ name, about, link }) => (
              <li key={name} className="py-4">
                <h3 className="font-bold text-[1.1875rem]">
                  {link ? <OutsideLink link={link}>{name}</OutsideLink> : name}
                </h3>
                <p className="mt-1">{about}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {links.length > 0 ? (
        <section aria-labelledby="org-links-heading">
          <h2 id="org-links-heading" className={ORGANIZATION_HEADING}>
            Before you go
          </h2>
          <ul>
            {links.map(({ name, link }) => (
              <li key={link}>
                <OutsideLink
                  link={link}
                  className={`${ORGANIZATION_LINK} inline-flex min-h-11 items-center`}
                >
                  {name}
                </OutsideLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {groups.length > 0 || places.length > 0 ? (
        <section aria-labelledby="org-places-heading">
          <h2 id="org-places-heading" className={ORGANIZATION_HEADING}>
            {groups.length > 0 ? 'Programs' : places.length > 1 ? 'Places' : 'Where'}
          </h2>
          <OrganizationMap places={[...groups.flatMap((group) => group.places), ...places]} />
          <div className={`${ORGANIZATION_CARD} divide-y divide-line py-0 text-ink`}>
            {groups.map(({ name, link, places: theirs }) => (
              <section key={name} className="py-5">
                <h3 className="flex flex-wrap items-baseline justify-between gap-x-6 font-bold text-[1.1875rem]">
                  {link ? <OutsideLink link={link}>{name}</OutsideLink> : name}
                  {theirs.length > 1 ? (
                    <span className="font-normal text-[1rem] text-ink2">
                      {theirs.length} places
                    </span>
                  ) : null}
                </h3>
                <PlaceList places={theirs} />
              </section>
            ))}
            {places.length > 0 ? (
              <section className="py-5">
                {groups.length > 0 ? (
                  <h3 className="font-bold text-[1.1875rem]">Also here</h3>
                ) : null}
                <PlaceList places={places} />
              </section>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

/** Equipment that belongs to no one sport's part. */
export function OrganizationEquipment({ page }: { page: OrganizationPage }) {
  const equipment = (page.equipment ?? []).filter(({ sport }) => !sport);
  if (equipment.length === 0) return null;
  return (
    <section aria-labelledby="org-equipment-heading">
      <h2 id="org-equipment-heading" className={ORGANIZATION_HEADING}>
        Equipment you can use there
      </h2>
      <EquipmentCards equipment={equipment} />
    </section>
  );
}

function ContactLine({
  icon: Icon,
  href,
  children,
}: {
  icon: LucideIcon;
  href: string;
  children: string;
}) {
  return (
    <li>
      <a
        href={href}
        {...(/^https?:/.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        className="flex min-h-11 items-start gap-2.5 py-2"
      >
        <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-ink2" />
        <span className="min-w-0 underline underline-offset-4 [overflow-wrap:anywhere]">
          {children}
        </span>
      </a>
    </li>
  );
}

/** How to reach them: only what they publish themselves. */
export function OrganizationContact({ page }: { page: OrganizationPage }) {
  const { phone, email, address, social = [] } = page;
  const website = safeHref(page.website ?? null);
  const contact = safeHref(page.contact ?? null);
  if (!website && !phone && !email && !address && !contact && social.length === 0) return null;
  return (
    <section aria-labelledby="org-contact-heading" className={`${ORGANIZATION_CARD} mt-8 text-ink`}>
      <h2 id="org-contact-heading" className="font-bold font-display text-[1.375rem]">
        Contact
      </h2>
      <ul className="mt-2">
        {phone ? (
          <ContactLine icon={Phone} href={dial(phone)}>
            {phone}
          </ContactLine>
        ) : null}
        {email ? (
          <ContactLine icon={Mail} href={`mailto:${email}`}>
            {email}
          </ContactLine>
        ) : null}
        {contact ? (
          <ContactLine icon={MessageSquare} href={contact}>
            Contact page
          </ContactLine>
        ) : null}
        {website ? (
          <ContactLine icon={Globe} href={website}>
            {hostOf(website)}
          </ContactLine>
        ) : null}
        {address ? (
          <ContactLine icon={MapPin} href={directions(address)}>
            {address}
          </ContactLine>
        ) : null}
      </ul>
      {social.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-x-5 border-line border-t pt-2">
          {social.map(({ name, link }) => (
            <li key={link}>
              <OutsideLink
                link={link}
                className={`${ORGANIZATION_LINK} flex min-h-11 items-center`}
              >
                {name}
              </OutsideLink>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The wiki's form, to add to the page or correct it. */
export function KnowMore({ page: { form } }: { page: OrganizationPage }) {
  if (!form) return null;
  return (
    <section className="mt-4 rounded-2xl border-2 border-gold bg-paper p-5 text-ink">
      <h2 className="font-bold font-display text-[1.375rem]">Know more?</h2>
      <p className="mt-2 text-ink2">Anyone can add to this page. We check it first.</p>
      <OutsideLink
        link={form}
        className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint"
      >
        <Camera aria-hidden="true" className="h-4.5 w-4.5" />
        Add photos or details
      </OutsideLink>
    </section>
  );
}
