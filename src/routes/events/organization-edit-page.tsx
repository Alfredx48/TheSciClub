import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { BackLink } from '@/components/back-link';
import { useAccount } from '@/lib/account';
import { useMyOrganizations } from '@/lib/organization-representatives';
import { useOrganizations } from '@/lib/organizations';
import { OrganizationEditor } from '@/routes/admin/organization-editor';
import { OrganizationDetailsForm } from '@/routes/events/organization-details-form';

/**
 * Edit on an organization's page (the owner, 2026-12-10: "add one for org and
 * club admins"): the same form as Admin › Organizations, for the club's
 * administrators and the organization's org admins. The database checks the
 * same (can_edit_organization, 20261210230000); anybody else is sent back to
 * the page.
 */
export default function OrganizationEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const mine = useMyOrganizations(memberId);
  const { byId, loading } = useOrganizations();
  // The organization saved and its new logo did not.
  const [warning, setWarning] = useState<string | null>(null);
  const page = `/events/organizations/${id ?? ''}`;
  const organization = id ? (byId.get(id) ?? null) : null;
  // Back to the page it was opened from, so the page is not in the history twice;
  // to the page itself when it was opened straight from a link.
  const leave = () => {
    if (location.key !== 'default') void navigate(-1);
    else void navigate(page, { replace: true });
  };

  if (account.status === 'loading' || loading || (memberId && mine.loading)) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  const administrator = account.status === 'member' && account.isAdmin;
  if (!organization || !(administrator || mine.ids.has(organization.id))) {
    return <Navigate to={page} replace />;
  }

  return (
    <div className="flex-1 overflow-y-auto p-4">
      <div className="mx-auto max-w-[720px]">
        <BackLink to={page} label={organization.name} />
        {warning ? (
          <div className="mt-3">
            <p role="alert" className="text-destructive">
              {warning}
            </p>
            <button
              type="button"
              onClick={leave}
              className="mt-3 min-h-[44px] rounded-lg bg-action px-4 font-bold text-white"
            >
              Back to {organization.name}
            </button>
          </div>
        ) : (
          <>
            <OrganizationEditor
              organization={organization}
              administrator={administrator}
              onCancel={leave}
              onSaved={(problem) => {
                if (problem) setWarning(problem);
                else leave();
              }}
            />
            <OrganizationDetailsForm organizationId={organization.id} />
          </>
        )}
      </div>
    </div>
  );
}
