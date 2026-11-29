import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { OrganizationCombobox } from '@/components/organization-combobox';
import { describeThrown } from '@/lib/describe-error';
import {
  addRepresentative,
  fetchRepresentatives,
  type Representative,
  removeRepresentative,
} from '@/lib/organization-representatives';
import { useOrganizations } from '@/lib/organizations';
import { SmallButton } from '@/routes/admin/controls';
import { type AdminMember, fetchMemberPage } from '@/routes/admin/members-admin';
import { cityAndState } from '@/types/domain';

function MemberLine({ member }: { member: AdminMember }) {
  const where = member.city ? cityAndState(member) : null;
  return (
    <span className="min-w-0 flex-1">
      <span className="block font-bold text-[0.875rem] text-ink">{member.displayName}</span>
      <span className="block text-[0.75rem] text-grey">
        {[member.username ? `@${member.username}` : null, where].filter(Boolean).join(' · ')}
      </span>
    </span>
  );
}

/**
 * Who speaks for which organization (20261005010000), for an administrator.
 *
 * A member linked here can add events for that organization, and change or
 * delete the ones added in the club, and invite without a cap. Organization
 * accounts can also edit their linked organizations' details. The owner chose an in-app
 * control for it, where the administrator flag is set only in the database.
 *
 * Unlinking leaves the organization's events where they are. They are the
 * organization's, not the person's.
 *
 * Only members who have joined and are active are offered: a directory row
 * from the seed is nobody anybody could sign in as, and `admin_add_representative`
 * refuses both anyway. Found by a search the database answers, 20 at a
 * time (20261029230000), so nobody past the first 1,000 is out of reach.
 * Answers appear under the box as it is typed in, and one is pressed to choose.
 */
export function RepresentativesSection() {
  const { organizations, byId, loading: organizationsLoading } = useOrganizations();
  const [representatives, setRepresentatives] = useState<Representative[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [organizationId, setOrganizationId] = useState('');
  const [chosen, setChosen] = useState<AdminMember | null>(null);
  const [find, setFind] = useState('');
  const [choices, setChoices] = useState<AdminMember[]>([]);
  // What `choices` answers, so an older answer is never shown for newer words.
  const [searched, setSearched] = useState('');
  const [findError, setFindError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await fetchRepresentatives();
    if (result.ok) {
      setRepresentatives(result.representatives);
      setError(null);
    } else setError(result.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Joined and active, matching what is typed, a moment after typing stops.
  useEffect(() => {
    let live = true;
    setFindError(null);
    if (find.trim() === '') return;
    const wait = setTimeout(() => {
      void fetchMemberPage({ query: find, filter: 'active', limit: 20 }).then((result) => {
        if (!live) return;
        if (result.ok) {
          setChoices(result.members);
          setSearched(find);
        } else setFindError(result.error);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [find]);

  function run(key: string, action: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(key);
    action()
      .then(async (result) => {
        if (!result.ok) {
          setError(result.error ?? 'That did not work.');
          return;
        }
        await load();
        if (key === 'add') setChosen(null);
      })
      .catch((e: unknown) => {
        setError(describeThrown(e, 'That did not work.'));
      })
      .finally(() => {
        setBusy(null);
      });
  }

  const eligible = [...choices].sort((a, b) => a.displayName.localeCompare(b.displayName));
  const alreadyLinked = representatives.some(
    (r) => r.organizationId === organizationId && r.memberId === chosen?.id,
  );

  // Grouped by organization, in the directory's own order.
  const byOrganization = organizations
    .map((o) => ({
      organization: o,
      people: representatives.filter((r) => r.organizationId === o.id),
    }))
    .filter((group) => group.people.length > 0);

  return (
    <>
      <h2 className="mt-4 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
        Org admins
      </h2>
      <p className="mt-1 mb-2 text-[0.75rem] text-grey leading-[1.45]">
        An org admin can add events for their organization from Events, change or delete the ones
        added in the club, make members its mentors from their profiles, and invite people without a
        limit. Organization accounts can also edit their organizations' details. Removing an org
        admin leaves existing events, mentors and invites as they are.
      </p>

      {error ? (
        <p
          role="alert"
          className="mb-2 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
        >
          {error}
        </p>
      ) : null}

      <div className="rounded-[14px] border border-line bg-paper p-3">
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="min-w-[180px] flex-1">
            {/* Search and the whole list in one (the owner, 2026-11-28). */}
            <OrganizationCombobox
              id="rep-organization"
              label="Organization"
              labelClassName="block font-bold text-[0.75rem] text-ink"
              yours={[]}
              others={organizations}
              value={organizationId}
              onChange={setOrganizationId}
              placeholder={
                organizationsLoading ? 'Loading organizations…' : 'Choose or type to search'
              }
              disabled={organizationsLoading}
              className="mt-1.5 min-h-[44px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink outline-none focus:border-emphasis"
            />
          </div>
          <div className="min-w-[180px] flex-1">
            {chosen ? (
              <>
                <p className="block font-bold text-[0.75rem] text-ink">Member</p>
                <div className="mt-1.5 flex items-center gap-2 rounded-[11px] border-[1.6px] border-line bg-paper py-1 pr-1 pl-3">
                  <MemberLine member={chosen} />
                  <button
                    type="button"
                    aria-label={`Change from ${chosen.displayName}`}
                    onClick={() => {
                      setChosen(null);
                    }}
                    className="min-h-[44px] rounded-lg px-3 font-semibold text-[0.8125rem] text-emphasis hover:bg-tint"
                  >
                    Change
                  </button>
                </div>
              </>
            ) : (
              <>
                <label htmlFor="rep-find" className="block font-bold text-[0.75rem] text-ink">
                  Find a member
                </label>
                <input
                  id="rep-find"
                  type="search"
                  autoComplete="off"
                  value={find}
                  onChange={(e) => {
                    setFind(e.target.value);
                  }}
                  placeholder="Name, email or @username"
                  className="mt-1.5 min-h-[44px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.875rem] text-ink"
                />
                {findError ? (
                  <p role="alert" className="mt-1.5 text-[0.8125rem] text-destructive">
                    {findError}
                  </p>
                ) : find.trim() === '' || searched !== find ? null : eligible.length === 0 ? (
                  <p role="status" className="mt-1.5 text-[0.8125rem] text-grey">
                    Nobody matches that.
                  </p>
                ) : (
                  <ul
                    aria-label="Members"
                    className="mt-1.5 rounded-[11px] border border-line py-1"
                  >
                    {eligible.map((member) => (
                      <li key={member.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setChosen(member);
                            setFind('');
                          }}
                          className="flex min-h-[44px] w-full items-center px-3 py-1.5 text-left hover:bg-tint"
                        >
                          <MemberLine member={member} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
        {alreadyLinked ? (
          <p className="mt-2 text-[0.75rem] text-grey">They are already its org admin.</p>
        ) : null}
        <button
          type="button"
          disabled={!organizationId || !chosen || alreadyLinked || busy !== null}
          onClick={() => {
            if (chosen) run('add', () => addRepresentative(organizationId, chosen.id));
          }}
          className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[11px] bg-action font-bold font-head text-[0.875rem] text-white disabled:opacity-40"
        >
          {busy === 'add' ? 'Adding…' : 'Make org admin'}
        </button>
      </div>

      <div className="mt-3 overflow-hidden rounded-[14px] border border-line bg-paper">
        {loading ? (
          <p className="py-6 text-center text-[0.8125rem] text-grey">Loading…</p>
        ) : byOrganization.length === 0 ? (
          <p className="px-3 py-6 text-center text-[0.8125rem] text-grey leading-[1.45]">
            No org admins yet. Administrators can add events for any organization.
          </p>
        ) : (
          byOrganization.map(({ organization, people }) => (
            <div key={organization.id} className="border-line border-b p-3 last:border-b-0">
              <h3 className="font-extrabold font-head text-[0.90625rem] text-ink">
                {byId.get(organization.id)?.name ?? organization.name}
              </h3>
              <ul>
                {people.map((person) => {
                  const key = `${person.organizationId}:${person.memberId}`;
                  return (
                    <li key={key} className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 text-[0.84375rem] text-ink">
                        {person.displayName}
                        {person.memberStatus !== 'active' ? (
                          <span className="text-grey">
                            {' '}
                            · {person.memberStatus}, so cannot use it
                          </span>
                        ) : null}
                      </span>
                      {busy === key ? (
                        <Loader2 className="h-4 w-4 animate-spin text-grey" />
                      ) : (
                        <SmallButton
                          destructive
                          aria-label={`Remove ${person.displayName} as an org admin of ${organization.name}`}
                          onClick={() => {
                            run(key, () =>
                              removeRepresentative(person.organizationId, person.memberId),
                            );
                          }}
                        >
                          Remove
                        </SmallButton>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </>
  );
}
