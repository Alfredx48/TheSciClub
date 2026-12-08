import { matchesSearch } from '@/lib/search';
import { organizationTown } from '@/routes/events/organization-places';
import type { Organization } from '@/types/domain';

/**
 * Every word of the search somewhere in the name, short code or a place (the
 * owner, 2026-10-28).
 */
export function matchesOrganizationSearch(organization: Organization, search: string): boolean {
  return matchesSearch(
    [
      organization.name,
      organization.shortCode,
      organizationTown(organization),
      ...(organization.places ?? []).flatMap((place) => [place.label, place.city, place.state]),
    ],
    search,
  );
}
