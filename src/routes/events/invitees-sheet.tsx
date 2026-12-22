import { Link } from 'react-router-dom';
import { MemberAvatar } from '@/components/member-avatar';
import { PageSheet } from '@/components/page-sheet';
import type { EventVisibility } from '@/lib/event-audience';

const SUBHEADING =
  'mt-4 mb-2 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]';

/**
 * Who is invited to an invite-only event, and who added or changed it (the owner,
 * 2026-11-07): for its organizers and its guests alike (20261107130000).
 * A guest is shown only the members the directory shows them.
 */
export function InviteesSheet({
  visibility,
  organizationName,
  hasCohosts = false,
  readerId,
  onClose,
}: {
  visibility: EventVisibility;
  organizationName: string | null;
  /** Its co-hosts' org admins see it too (20261107150000). */
  hasCohosts?: boolean;
  readerId: string | null;
  onClose: () => void;
}) {
  const invitees = visibility.invitees ?? [];
  const unseen = visibility.inviteeCount - invitees.length;
  const row = 'flex min-h-[48px] items-center gap-3 rounded-[12px] px-1.5 py-1.5 hover:bg-tint';
  const you = (id: string, name: string) => (id === readerId ? `${name} (you)` : name);
  // Whoever added it, then whoever changed it or invited people (20261107140000).
  const organizers = [
    ...(visibility.addedBy ? [{ person: visibility.addedBy, did: 'Added it' }] : []),
    ...visibility.changedBy
      .filter((person) => person.id !== visibility.addedBy?.id)
      .map((person) => ({ person, did: 'Changed it' })),
  ];

  return (
    <PageSheet
      title="Who’s invited"
      closeLabel="Close the list"
      onClose={onClose}
      bodyClassName="pb-2"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="min-h-[48px] w-full rounded-xl bg-tint px-5 font-bold font-head text-[0.9375rem] text-emphasis transition-colors hover:bg-line"
        >
          Done
        </button>
      }
    >
      <h3 className={SUBHEADING}>Organized by</h3>
      {organizers.length > 0 ? (
        <ul className="flex flex-col">
          {organizers.map(({ person, did }) => (
            <li key={person.id}>
              <Link to={`/peers/${person.id}`} className={row}>
                <MemberAvatar
                  id={person.id}
                  displayName={person.displayName}
                  photoPath={person.photoPath}
                />
                <span className="min-w-0">
                  <span className="block truncate font-bold text-[0.9375rem]">
                    {you(person.id, person.displayName)}
                  </span>
                  <span className="block text-[0.78125rem] text-grey">{did}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
        {organizationName
          ? `${organizationName}’s${hasCohosts ? ' and its co-hosts’' : ''} org admins`
          : 'Its organizers'}{' '}
        and the club’s administrators can see it too.
      </p>

      <h3 className={SUBHEADING}>Invited ({visibility.inviteeCount})</h3>
      {invitees.length === 0 ? (
        <p className="text-[0.875rem] text-ink2">Nobody yet.</p>
      ) : (
        <ul className="flex flex-col">
          {invitees.map((member) => (
            <li key={member.id}>
              <Link to={`/peers/${member.id}`} className={row}>
                <MemberAvatar
                  id={member.id}
                  displayName={member.displayName}
                  photoPath={member.photoPath}
                />
                <span className="min-w-0">
                  <span className="block truncate font-bold text-[0.9375rem]">
                    {you(member.id, member.displayName)}
                  </span>
                  {member.username ? (
                    <span className="block text-[0.78125rem] text-grey">@{member.username}</span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {unseen > 0 ? (
        <p className="mt-1.5 text-[0.8125rem] text-grey">
          {unseen === 1 ? '1 more is' : `${unseen} more are`} not shown to you.
        </p>
      ) : null}
    </PageSheet>
  );
}
