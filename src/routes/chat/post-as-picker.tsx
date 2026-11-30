import { Check } from 'lucide-react';
import { useId } from 'react';
import { MemberAvatar } from '@/components/member-avatar';
import { useChatAuthors } from '@/lib/chat/authors';
import { cn } from '@/lib/utils';
import { OrganizationBadge } from '@/routes/events/organization-badge';
import type { Organization } from '@/types/domain';

/** Who a new post is from: the member, or an organization they run. */
export function PostAsPicker({
  memberId,
  memberName,
  organizations,
  value,
  onChange,
}: {
  memberId: string;
  memberName: string;
  organizations: Pick<Organization, 'id' | 'name' | 'shortCode' | 'logoPath'>[];
  /** An organization's id, or '' for the member's own profile. */
  value: string;
  onChange: (next: string) => void;
}) {
  const name = useId();
  const me = useChatAuthors([memberId]).get(memberId);
  const chosen = organizations.find(({ id }) => id === value);

  return (
    <fieldset className="mt-4">
      <legend className="font-bold text-[0.875rem] text-ink">Post as</legend>
      <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
        <Choice
          name={name}
          checked={!chosen}
          onSelect={() => {
            onChange('');
          }}
          mark={
            <MemberAvatar
              id={memberId}
              displayName={me?.displayName ?? memberName}
              photoPath={me?.photoPath}
              className="h-10 w-10 rounded-[12px]"
            />
          }
          title={me?.displayName ?? memberName}
          detail="Your profile"
        />
        {organizations.map((organization) => (
          <Choice
            key={organization.id}
            name={name}
            checked={chosen?.id === organization.id}
            onSelect={() => {
              onChange(organization.id);
            }}
            mark={
              <OrganizationBadge
                organization={organization}
                className="h-10 w-10 rounded-[12px] text-[0.62rem]"
              />
            }
            title={organization.name}
            detail="Organization"
          />
        ))}
      </div>
      <p className="mt-1.5 text-[0.78125rem] text-grey leading-[1.45]" aria-live="polite">
        {chosen ? `Members see ${chosen.name} as the author, not your name.` : null}
      </p>
    </fieldset>
  );
}

function Choice({
  name,
  checked,
  onSelect,
  mark,
  title,
  detail,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  mark: React.ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={cn(
        'flex min-h-[58px] cursor-pointer items-center gap-3 rounded-[14px] border-[1.6px] bg-paper px-3 py-2 transition-colors',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-emphasis has-[:focus-visible]:outline-offset-2',
        checked ? 'border-emphasis bg-tint' : 'border-line hover:border-emphasis/40',
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="sr-only" />
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block break-words font-bold text-[0.875rem] text-ink leading-[1.3]">
          {title}
        </span>
        <span className="block text-[0.75rem] text-grey">{detail}</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'grid h-[22px] w-[22px] flex-none place-items-center rounded-full border-[1.6px]',
          checked ? 'border-emphasis bg-emphasis text-white' : 'border-line',
        )}
      >
        {checked ? <Check className="h-[13px] w-[13px]" strokeWidth={3} /> : null}
      </span>
    </label>
  );
}
