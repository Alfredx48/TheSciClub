import { Camera, Globe, type LucideIcon, Mail, MapPin, MessageSquare, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import { timeWords } from './dates';
import { dial, directions } from './place-facts';
import { LINK } from './shell';

const CARD = 'rounded-2xl border border-line bg-paper p-5 sm:p-6';

export const hostOf = (link = '') => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');

function ContactLine({
  icon: Icon,
  href,
  children,
}: {
  icon: LucideIcon;
  href: string;
  children: ReactNode;
}) {
  return (
    <li>
      <a href={href} className="flex min-h-11 items-start gap-2.5 py-2">
        <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-ink2" />
        <span className="min-w-0 underline underline-offset-4 [overflow-wrap:anywhere]">
          {children}
        </span>
      </a>
    </li>
  );
}

export interface Contact {
  phone?: string | undefined;
  /** Who answers, or when. */
  phoneNote?: string | undefined;
  email?: string | undefined;
  /** Their page with a form, or with everybody's number. */
  contact?: string | undefined;
  /** Their own list of dealers. */
  resellers?: string | undefined;
  /** Whom to ask for. */
  person?: string | undefined;
  website?: string | undefined;
  /** Their own page about handcycling. */
  cycling?: string | undefined;
  address?: string | undefined;
  social?: readonly { name: string; link: string }[] | undefined;
}

/** How to reach an organization or a maker: only what they publish themselves. */
export function ContactCard({
  phone,
  phoneNote,
  email,
  contact,
  resellers,
  person,
  website,
  cycling,
  address,
  social = [],
}: Contact) {
  return (
    <section className={CARD}>
      <h2 className="font-bold font-display text-[1.375rem]">Contact</h2>
      <ul className="mt-2">
        {phone && (
          <ContactLine icon={Phone} href={dial(phone)}>
            {phone}
          </ContactLine>
        )}
        {phoneNote && (
          <li className="pb-2 pl-7.5 text-[0.9375rem] text-ink2">{timeWords(phoneNote)}</li>
        )}
        {person && <li className="py-2">Ask for {person}</li>}
        {email && (
          <ContactLine icon={Mail} href={`mailto:${email}`}>
            {email}
          </ContactLine>
        )}
        {contact && (
          <ContactLine icon={MessageSquare} href={contact}>
            Contact page
          </ContactLine>
        )}
        {website && (
          <ContactLine icon={Globe} href={website}>
            {hostOf(website)}
          </ContactLine>
        )}
        {resellers && (
          <ContactLine icon={Globe} href={resellers}>
            Find a dealer
          </ContactLine>
        )}
        {cycling && (
          <ContactLine icon={Globe} href={cycling}>
            Their handcycling page
          </ContactLine>
        )}
        {address && (
          <ContactLine icon={MapPin} href={directions(address)}>
            {address}
          </ContactLine>
        )}
      </ul>
      {social.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-5 border-line border-t pt-2">
          {social.map(({ name, link }) => (
            <li key={name}>
              <a href={link} className={`${LINK} flex min-h-11 items-center`}>
                {name}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The way to add to the page or correct it, and what nobody has told us yet. */
export function FillIn({ missing = [], href }: { missing?: readonly string[]; href: string }) {
  return (
    <section className="rounded-2xl border-2 border-gold bg-paper p-5 sm:p-6">
      <h2 className="font-bold font-display text-[1.375rem]">
        {missing.length > 0 ? 'Can you fill these in?' : 'Help us stay up to date'}
      </h2>
      {missing.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {missing.map((what) => (
            <li key={what}>{what}</li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-ink2">
        Anyone can change this page, without an account. We check it first.
      </p>
      <a
        href={href}
        className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint"
      >
        <Camera aria-hidden="true" className="h-4.5 w-4.5" />
        Add photos or details
      </a>
    </section>
  );
}
