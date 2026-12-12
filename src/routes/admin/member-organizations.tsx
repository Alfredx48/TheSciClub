import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { OrganizationCombobox } from '@/components/organization-combobox';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import type { JoinedVia } from '@/lib/organization-members';
import { useOrganizations } from '@/lib/organizations';
import { getSupabase } from '@/lib/supabase';
import { SmallButton } from '@/routes/admin/controls';

/** How they came to be in it, said for an administrator. */
const HOW_THEY_JOINED: Record<JoinedVia, string> = {
  join: 'Joined it themselves',
  invite: 'Joined by an invite for it',
  code: 'Joined by its QR code or link',
  check_in: 'Checked in to one of its events',
  org_admin: 'Org admin',
  added: 'Added by an administrator',
  mentor: 'Mentor',
};

interface Membership {
  organizationId: string;
  joinedVia: JoinedVia;
  isOrgAdmin: boolean;
}

interface MembershipRow {
  organization_id: string;
  joined_via: JoinedVia;
  is_org_admin: boolean;
}

/** Every organization the member is in, for an administrator (20261212000000). */
export async function fetchMemberOrganizations(
  memberId: string,
): Promise<{ ok: true; memberships: Membership[] } | { ok: false; error: string }> {
  const refusal = 'Could not load their organizations.';
  try {
    const { data, error } = (await getSupabase().rpc('admin_member_organizations', {
      p_member: memberId,
    })) as { data: MembershipRow[] | null; error: Failure | null };
    if (error) return { ok: false, error: describeError(error, refusal) };
    return {
      ok: true,
      memberships: (data ?? []).map((row) => ({
        organizationId: row.organization_id,
        joinedVia: row.joined_via,
        isOrgAdmin: row.is_org_admin,
      })),
    };
  } catch (thrown) {
    return { ok: false, error: describeThrown(thrown, refusal) };
  }
}

/** Adds the member to an organization, or takes them out of it. */
export async function setOrganizationMember(
  memberId: string,
  organizationId: string,
  belongs: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = belongs ? 'They were not added.' : 'They were not removed.';
  try {
    const { error } = (await getSupabase().rpc('admin_set_organization_member', {
      p_member: memberId,
      p_organization: organizationId,
      p_belongs: belongs,
    })) as { error: Failure | null };
    if (error) return { ok: false, error: describeError(error, refusal) };
    return { ok: true };
  } catch (thrown) {
    return { ok: false, error: describeThrown(thrown, refusal) };
  }
}

/**
 * Which organizations a member belongs to, and a way to change it, on their
 * row in Admin › Members. The owner, 2026-12-12: "Give Sci club admin the
 * ability to change the membership of users. People keep getting added as
 * members of The SCI Club when they should be members of Craig Hospital."
 *
 * Moving somebody is Remove on one and Add on the other. Nobody is told,
 * as nobody is told when they leave. Removing an org admin is refused by the
 * database, which says to unlink them under Representatives first.
 */
export function MemberOrganizations({
  memberId,
  showLegend = true,
  onChanged,
}: {
  memberId: string;
  /** Off in a sheet whose heading already says it. */
  showLegend?: boolean;
  /** After an organization is added or removed. */
  onChanged?: () => void;
}) {
  const { organizations, byId, loading: organizationsLoading } = useOrganizations();
  const [memberships, setMemberships] = useState<Membership[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await fetchMemberOrganizations(memberId);
    if (result.ok) setMemberships(result.memberships);
    else setError(result.error);
  }, [memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(organizationId: string, belongs: boolean) {
    setBusy(organizationId);
    setError(null);
    const result = await setOrganizationMember(memberId, organizationId, belongs);
    if (result.ok) {
      if (belongs) setAdding('');
      await load();
      onChanged?.();
    } else setError(result.error);
    setBusy(null);
  }

  const inIds = new Set((memberships ?? []).map((m) => m.organizationId));
  const addable = organizations.filter((o) => !inIds.has(o.id));
  const fieldId = `member-organization-${memberId}`;

  return (
    <fieldset className="min-w-0 sm:col-span-2">
      <legend className={showLegend ? 'mb-2 font-bold text-[0.75rem] text-grey' : 'sr-only'}>
        Organizations
      </legend>
      {memberships === null ? (
        error ? null : (
          <p role="status" className="flex items-center gap-2 text-[0.8125rem] text-grey">
            <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            Loading their organizations…
          </p>
        )
      ) : memberships.length === 0 ? (
        <p className="text-[0.8125rem] text-ink2">Not a member of any organization.</p>
      ) : (
        <ul className="grid gap-1.5">
          {memberships.map((m) => {
            const name = byId.get(m.organizationId)?.name ?? 'An organization';
            return (
              <li key={m.organizationId} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-[0.875rem] text-ink">{name}</span>
                  <span className="block text-[0.75rem] text-grey">
                    {m.isOrgAdmin ? 'Org admin' : HOW_THEY_JOINED[m.joinedVia]}
                  </span>
                </span>
                {/* Not red, and not the word of Membership's Remove, which takes them
                    out of the club: this only takes them out of the organization. */}
                <SmallButton
                  aria-label={`Remove from ${name}`}
                  disabled={busy !== null}
                  onClick={() => {
                    void change(m.organizationId, false);
                  }}
                >
                  {busy === m.organizationId ? 'Removing…' : 'Remove from org'}
                </SmallButton>
              </li>
            );
          })}
        </ul>
      )}
      {memberships !== null ? (
        <div className="mt-3 flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <OrganizationCombobox
              id={fieldId}
              label="Add to an organization"
              labelClassName="block font-bold text-[0.75rem] text-ink"
              yours={[]}
              others={addable}
              value={adding}
              onChange={setAdding}
              placeholder={
                organizationsLoading ? 'Loading organizations…' : 'Choose or type to search'
              }
              disabled={organizationsLoading || busy !== null}
              className="mt-1.5 min-h-[44px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink outline-none focus:border-emphasis"
            />
          </div>
          <div className="mt-6 flex-none">
            <SmallButton
              disabled={!adding || busy !== null}
              onClick={() => {
                void change(adding, true);
              }}
            >
              {busy === adding && adding ? 'Adding…' : 'Add'}
            </SmallButton>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
