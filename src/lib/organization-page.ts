import { useEffect, useState } from 'react';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * What an organization's page says besides its row in the directory: how to
 * reach it, what it offers for each sport, its equipment, photos and places,
 * as the public wiki (wiki.ablebodied.org) has it.
 *
 * The table organization_pages has it, in this shape. Until a database has
 * that table and its content, a small file in public/organization-pages/,
 * written from the wiki's data, stands in.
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
onForgetSharedReads(() => {
  read.clear();
});

/** The one its editors save (20261229213000); null where there is none, or no table yet. */
async function readSaved(id: string): Promise<OrganizationPage | null> {
  const { data } = await getSupabase()
    .from('organization_pages')
    .select('page')
    .eq('organization_id', id)
    .maybeSingle<{ page: OrganizationPage }>();
  return data?.page ?? null;
}

/** The one made from the wiki. Where there is none, the site answers with the app's own HTML. */
async function readMade(name: string): Promise<OrganizationPage | null> {
  const response = await fetch(`/organization-pages/${organizationPageKey(name)}.json`);
  if (!response.headers.get('content-type')?.includes('json')) return null;
  const page = (await response.json()) as OrganizationPage;
  return page.wiki ? page : null;
}

/** Null while it loads, and for an organization the wiki does not have. */
export function useOrganizationPage(
  organization: { id: string; name: string } | undefined,
): OrganizationPage | null {
  const id = organization?.id;
  const name = organization?.name;
  const [found, setFound] = useState<{ id: string; page: OrganizationPage | null } | null>(null);
  useEffect(() => {
    if (id === undefined || name === undefined) return;
    let live = true;
    let reading = read.get(id);
    if (!reading) {
      reading = readSaved(id)
        .catch(() => null)
        .then((saved) => saved ?? readMade(name))
        .catch(() => {
          // Asked again the next time it is opened.
          read.delete(id);
          return null;
        });
      read.set(id, reading);
    }
    void reading.then((page) => {
      if (live) setFound({ id, page });
    });
    return () => {
      live = false;
    };
  }, [id, name]);
  return found !== null && found.id === id ? found.page : null;
}
