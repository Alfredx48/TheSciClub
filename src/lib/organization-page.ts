import { useEffect, useState } from 'react';

/**
 * What an organization's page says besides its row in the directory: how to
 * reach it, what it offers for each sport, its equipment, photos and places,
 * as the public wiki (wiki.ablebodied.org) has it.
 *
 * For now each organization's is a small file in public/organization-pages/,
 * written from the wiki's data. The plan is a table that the app and the wiki
 * both read, and that org admins edit; its rows will have this shape.
 */

export interface PagePhoto {
  src: string;
  /** Whose it is. */
  from?: string;
  /** The page it was found on. */
  page?: string;
  description?: string;
  /** The sport it shows, by its id. */
  sport?: string;
}

export interface PageFact {
  name: string;
  value: string;
  link?: string;
}

export interface PageProgram {
  name: string;
  about?: string;
  facts?: PageFact[];
  link?: string;
  photos?: PagePhoto[];
}

export interface PageSport {
  id: string;
  name: string;
  /** The small Markdown of descriptions, as every `about` here. */
  about?: string;
  facts?: PageFact[];
  programs?: PageProgram[];
  /** What it offers of this sport, in a few words each. */
  offers?: string[];
  link?: string;
}

export interface PageEquipment {
  name: string;
  /** Shown with this sport, rather than on its own. */
  sport?: string;
  kind?: string;
  eAssist?: 'yes' | 'option';
  /** Only where it is known. */
  quad?: true;
  /** The model's picture, not of the very one they have. */
  picture?: string;
  /** The model in the picture, where theirs is not known. */
  example?: string;
  /** Its page on the wiki. */
  page?: string;
}

export interface PagePlace {
  name?: string;
  town?: string;
  address?: string;
  /** The address names its town too. */
  whole?: true;
  phone?: string;
  note?: string;
  latitude?: number;
  longitude?: number;
}

/** A program and the places it meets at. */
export interface PageGroup {
  name: string;
  link?: string;
  places: PagePlace[];
}

export interface OrganizationPage {
  /** Its page on the public wiki. */
  wiki?: string;
  /** The form anyone can send photos and corrections with. */
  form?: string;
  /** What it does, in a sentence or two. */
  lead?: string;
  /** In place of the directory's description, where it says more. */
  about?: string;
  website?: string;
  phone?: string;
  email?: string;
  /** Their page with a form. */
  contact?: string;
  address?: string;
  social?: { name: string; link: string }[];
  offers?: string[];
  cost?: string;
  season?: string;
  hours?: string[];
  gear?: string;
  photos?: PagePhoto[];
  videos?: { title: string; url: string; by?: string; poster?: string }[];
  sports?: PageSport[];
  equipment?: PageEquipment[];
  programs?: PageProgram[];
  groups?: PageGroup[];
  /** Its places with no program of their own named. */
  places?: PagePlace[];
  links?: { name: string; link: string }[];
}

/** The file's name, from the organization's. */
export const organizationPageKey = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const read = new Map<string, Promise<OrganizationPage | null>>();

/** Null where there is none: the site answers with the app's own HTML then. */
async function readPage(key: string): Promise<OrganizationPage | null> {
  const response = await fetch(`/organization-pages/${key}.json`);
  if (!response.headers.get('content-type')?.includes('json')) return null;
  const page = (await response.json()) as OrganizationPage;
  return page.wiki ? page : null;
}

/** Null while it loads, and for an organization the wiki does not have. */
export function useOrganizationPage(name: string | undefined): OrganizationPage | null {
  const key = name === undefined ? '' : organizationPageKey(name);
  const [found, setFound] = useState<{ key: string; page: OrganizationPage | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    let reading = read.get(key);
    if (!reading) {
      reading = readPage(key).catch(() => {
        // Asked again the next time it is opened.
        read.delete(key);
        return null;
      });
      read.set(key, reading);
    }
    void reading.then((page) => {
      if (live) setFound({ key, page });
    });
    return () => {
      live = false;
    };
  }, [key]);
  return found?.key === key ? found.page : null;
}
