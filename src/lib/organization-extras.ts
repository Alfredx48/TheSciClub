import { useCallback, useEffect, useState } from 'react';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import type { EventPhoto, MorePhotoChange } from '@/lib/events';
import { preparePhoto } from '@/lib/image';
import { PHOTOS_BUCKET } from '@/lib/photos';
import { getSupabase } from '@/lib/supabase';

/**
 * How to reach an organization, what it offers, and the equipment it has
 * (20261223100000). Any member adds equipment; whoever may edit the
 * organization changes the rest. The database decides who.
 */

export const MAX_EQUIPMENT_PHOTOS = 4;
const PHOTO_EDGE = 1600;

export interface SocialPage {
  name: string;
  link: string;
}

export interface OrganizationDetails {
  website: string | null;
  phone: string | null;
  email: string | null;
  social: SocialPage[];
  offers: string[];
  cost: string | null;
  season: string | null;
  hours: string | null;
  photo_url: string | null;
  photo_credit: string | null;
}

/** Null: not known, so nothing is said. */
export type Known = 'yes' | 'option' | 'no' | null;

export interface Equipment {
  id: string;
  name: string;
  kind: string | null;
  about: string | null;
  e_assist: Known;
  quad_friendly: Known;
  /** The model's picture on the public wiki, for when nobody has added one of theirs. */
  picture_url: string | null;
  photos: EventPhoto[];
  /** Null when they have no profile to open. */
  added_by: string | null;
  added_by_name: string | null;
  can_change: boolean;
  mine: boolean;
}

export interface OrganizationExtras {
  details: OrganizationDetails | null;
  equipment: Equipment[];
}

const NOTHING: OrganizationExtras = { details: null, equipment: [] };

type Done = { ok: true } | { ok: false; error: string };

async function write(name: string, args: Record<string, unknown>, refusal: string): Promise<Done> {
  try {
    const { error } = (await getSupabase().rpc(name, args)) as { error: Failure | null };
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (thrown) {
    return { ok: false, error: describeThrown(thrown, refusal) };
  }
}

/** Empty while it loads, when it fails, and until 20261223100000 is on the database. */
export function useOrganizationExtras(organizationId: string | undefined) {
  const [read, setRead] = useState<{ of: string; extras: OrganizationExtras | null } | null>(null);
  const [reads, setReads] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reads is there to read them again.
  useEffect(() => {
    if (!organizationId) return;
    let live = true;
    const settle = (extras: OrganizationExtras | null) => {
      if (live) setRead({ of: organizationId, extras });
    };
    void Promise.resolve(
      getSupabase().rpc('organization_extras', { p_organization: organizationId }),
    ).then(
      ({ data }) => {
        settle(data as OrganizationExtras | null);
      },
      () => {
        settle(null);
      },
    );
    return () => {
      live = false;
    };
  }, [organizationId, reads]);

  const reload = useCallback(() => {
    setReads((n) => n + 1);
  }, []);
  const here = read?.of === organizationId ? read : null;
  return {
    ...(here?.extras ?? NOTHING),
    loading: here === null,
    /** The database answered: what is empty is known to be empty. */
    known: Boolean(here?.extras),
    reload,
  };
}

export function saveOrganizationDetails(
  organizationId: string,
  details: Omit<OrganizationDetails, 'photo_url' | 'photo_credit'>,
) {
  return write(
    'save_organization_details',
    {
      p_organization: organizationId,
      p_website: details.website,
      p_phone: details.phone,
      p_email: details.email,
      p_social: details.social,
      p_offers: details.offers,
      p_cost: details.cost,
      p_season: details.season,
      p_hours: details.hours,
    },
    'That was not saved. Try again.',
  );
}

export async function saveEquipment(
  organizationId: string,
  /** Null for a new one. */
  id: string | null,
  draft: {
    name: string;
    kind: string;
    about: string;
    eAssist: Known;
    quadFriendly: Known;
    photos: readonly MorePhotoChange[];
  },
): Promise<Done> {
  const refusal = 'The equipment was not saved. Try again.';
  try {
    const folder = crypto.randomUUID();
    const storage = getSupabase().storage.from(PHOTOS_BUCKET);
    const photos: { path: string; alt: string }[] = [];
    for (const photo of draft.photos) {
      if (photo.kind === 'keep') {
        photos.push({ path: photo.path, alt: photo.alt });
        continue;
      }
      const { blob, ext } = await preparePhoto(photo.file, PHOTO_EDGE, '#ffffff');
      const path = `equipment/${folder}/${crypto.randomUUID()}.${ext}`;
      const upload = await storage.upload(path, blob, { upsert: false, contentType: blob.type });
      if (upload.error) return { ok: false, error: describeError(upload.error, refusal) };
      photos.push({ path, alt: photo.alt });
    }
    return await write(
      'save_organization_equipment',
      {
        p_organization: organizationId,
        p_id: id,
        p_name: draft.name,
        p_kind: draft.kind,
        p_about: draft.about,
        p_e_assist: draft.eAssist,
        p_quad_friendly: draft.quadFriendly,
        p_photos: photos,
      },
      refusal,
    );
  } catch (thrown) {
    return { ok: false, error: describeThrown(thrown, refusal) };
  }
}

export const removeEquipment = (id: string) =>
  write('remove_organization_equipment', { p_id: id }, 'It was not removed. Try again.');

export const reportEquipment = (id: string, note: string) =>
  write(
    'report_organization_equipment',
    { p_id: id, p_note: note },
    'Your report was not sent. Try again.',
  );

export interface ReportedEquipment {
  equipment_id: string;
  organization_id: string;
  organization_name: string;
  name: string;
  about: string | null;
  photos: EventPhoto[];
  added_by_name: string | null;
  notes: string[];
  reports: number;
}

/** For the Reports tab. */
export function useReportedEquipment() {
  const [reported, setReported] = useState<ReportedEquipment[]>([]);
  const [reads, setReads] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reads is there to read them again.
  useEffect(() => {
    let live = true;
    void Promise.resolve(getSupabase().rpc('admin_reported_equipment')).then(
      ({ data }) => {
        if (live) setReported((data ?? []) as ReportedEquipment[]);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [reads]);

  const settle = useCallback(async (id: string, remove: boolean) => {
    const done = await write(
      'admin_settle_equipment_report',
      { p_id: id, p_remove: remove },
      'That was not saved. Try again.',
    );
    if (done.ok) setReads((n) => n + 1);
    return done;
  }, []);
  return { reported, settle };
}
