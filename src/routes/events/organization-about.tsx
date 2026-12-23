import { Check, Globe, Mail, MapPin, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import type { OrganizationDetails } from '@/lib/organization-extras';
import { ORGANIZATION_HEADING } from '@/routes/events/organization-heading';
import { EventDescription, safeHref } from '@/routes/events/rich-text';

/** Who they are: a photograph, their words, what they offer, and what it costs. */
export function OrganizationAbout({
  description,
  details,
}: {
  description: string;
  details: OrganizationDetails | null;
}) {
  const facts = [
    { name: 'Cost', words: details?.cost },
    { name: 'Time of year', words: details?.season },
    { name: 'Hours', words: details?.hours },
  ].filter((fact) => fact.words);
  const offers = details?.offers ?? [];
  if (!description && !details?.photo_url && offers.length === 0 && facts.length === 0) return null;
  return (
    <section aria-labelledby="org-about-heading">
      <h2 id="org-about-heading" className={ORGANIZATION_HEADING}>
        About
      </h2>
      {details?.photo_url ? (
        <figure className="relative overflow-hidden rounded-[14px] bg-tint">
          <img
            src={details.photo_url}
            alt=""
            loading="lazy"
            decoding="async"
            className="aspect-[16/9] w-full object-cover"
          />
          {details.photo_credit ? (
            <figcaption className="absolute right-0 bottom-0 max-w-full rounded-tl-[10px] bg-plate px-2.5 py-1 text-[0.75rem] text-white">
              Photo: {details.photo_credit}
            </figcaption>
          ) : null}
        </figure>
      ) : null}
      {/* The small Markdown events use: paragraphs, bold, lists, links. */}
      <EventDescription
        html=""
        text={description}
        className="mt-2.5 text-[0.9375rem] text-ink leading-[1.52] [&_a]:font-semibold [&_a]:text-emphasis [&_a]:underline [&_a]:[overflow-wrap:anywhere] [&_li]:mt-1 [&_li]:ml-5 [&_ol]:mt-2 [&_ol]:list-decimal [&_p:first-child]:mt-0 [&_p]:mt-2.5 [&_strong]:font-bold [&_ul]:mt-2 [&_ul]:list-disc"
      />
      {offers.length > 0 || facts.length > 0 ? (
        <div className="mt-3 rounded-[14px] border border-line bg-paper p-3.5">
          {offers.length > 0 ? (
            <ul className="space-y-1.5">
              {offers.map((offer) => (
                <li key={offer} className="flex items-start gap-2 text-[0.9375rem] text-ink">
                  <Check
                    aria-hidden="true"
                    className="mt-0.5 h-[18px] w-[18px] flex-none text-emphasis"
                  />
                  {offer}
                </li>
              ))}
            </ul>
          ) : null}
          {facts.length > 0 ? (
            <dl
              className={
                offers.length > 0 ? 'mt-3 space-y-2.5 border-line border-t pt-3' : 'space-y-2.5'
              }
            >
              {facts.map(({ name, words }) => (
                <div key={name}>
                  <dt className="text-[0.8125rem] text-ink2">{name}</dt>
                  <dd className="whitespace-pre-line text-[0.9375rem] text-ink">{words}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

const plain = (link: string) => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

function Row({ icon, href, children }: { icon: ReactNode; href: string; children: ReactNode }) {
  const outside = /^https?:/.test(href);
  return (
    <li className="border-line border-b last:border-b-0">
      <a
        href={href}
        {...(outside ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        className="flex min-h-[50px] items-center gap-3 py-2 text-[0.9375rem] text-ink underline decoration-1 underline-offset-2"
      >
        {icon}
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        {outside ? <span className="sr-only">(opens in a new tab)</span> : null}
      </a>
    </li>
  );
}

const ICON = 'h-[19px] w-[19px] flex-none text-ink2';

/** Phone, email, website, address, and their social pages. */
export function OrganizationContact({
  details,
  address,
}: {
  details: OrganizationDetails | null;
  /** Its main place, when that has a street. */
  address: string | null;
}) {
  const website = safeHref(details?.website ?? null);
  const social = (details?.social ?? []).flatMap(({ name, link }) => {
    const href = safeHref(link);
    return href ? [{ name, href }] : [];
  });
  const { phone, email } = details ?? {};
  if (!website && !phone && !email && !address && social.length === 0) return null;
  return (
    <section aria-labelledby="org-contact-heading">
      <h2 id="org-contact-heading" className={ORGANIZATION_HEADING}>
        Contact
      </h2>
      <div className="rounded-[14px] border border-line bg-paper px-3.5">
        <ul>
          {phone ? (
            <Row
              icon={<Phone aria-hidden="true" className={ICON} />}
              href={`tel:${phone.replace(/(?!^\+)\D/g, '')}`}
            >
              {phone}
            </Row>
          ) : null}
          {email ? (
            <Row icon={<Mail aria-hidden="true" className={ICON} />} href={`mailto:${email}`}>
              {email}
            </Row>
          ) : null}
          {website ? (
            <Row icon={<Globe aria-hidden="true" className={ICON} />} href={website}>
              {plain(website)}
            </Row>
          ) : null}
          {address ? (
            <Row
              icon={<MapPin aria-hidden="true" className={ICON} />}
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`}
            >
              {address}
            </Row>
          ) : null}
        </ul>
        {social.length > 0 ? (
          <ul
            aria-label="Social pages"
            className="flex flex-wrap gap-x-5 border-line border-t py-1 first:border-t-0"
          >
            {social.map(({ name, href }) => (
              <li key={href}>
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center font-bold text-[0.9375rem] text-emphasis underline underline-offset-2"
                >
                  {name}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
