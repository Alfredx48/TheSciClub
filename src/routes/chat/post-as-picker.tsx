import { Check, ChevronDown } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { MemberAvatar } from '@/components/member-avatar';
import { useChatAuthors } from '@/lib/chat/authors';
import { cn } from '@/lib/utils';
import { OrganizationBadge } from '@/routes/events/organization-badge';
import type { Organization } from '@/types/domain';

/** Who a new post is from: the member, or an organization they run. Folded behind a button. */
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
  const listId = useId();
  const toggle = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const me = useChatAuthors([memberId]).get(memberId);
  const chosen = organizations.find(({ id }) => id === value);
  const myName = me?.displayName ?? memberName;
  const myFace = (size: string) => (
    <MemberAvatar id={memberId} displayName={myName} photoPath={me?.photoPath} className={size} />
  );
  const orgMark = (organization: (typeof organizations)[number], size: string) => (
    <OrganizationBadge organization={organization} className={size} />
  );

  function close() {
    setOpen(false);
    toggle.current?.focus();
  }

  return (
    <div className="mt-3">
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen((current) => !current);
        }}
        className={cn(
          'flex min-h-11 max-w-full items-center gap-2 rounded-full border-[1.6px] bg-paper py-1 pr-3 pl-1 text-left transition-colors',
          open ? 'border-emphasis' : 'border-line hover:border-emphasis/40',
        )}
      >
        {chosen
          ? orgMark(chosen, 'h-8 w-8 rounded-full text-[0.5rem]')
          : myFace('h-8 w-8 rounded-full text-[0.6875rem]')}
        <span className="min-w-0 text-[0.8125rem] text-ink2 leading-[1.3]">
          Posting as <b className="font-bold text-ink">{chosen ? chosen.name : myName}</b>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('h-4 w-4 flex-none text-grey transition-transform', open && 'rotate-180')}
        />
      </button>

      {open ? (
        <fieldset
          id={listId}
          className="mt-2"
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Enter') {
              event.preventDefault();
              close();
            }
          }}
        >
          <legend className="sr-only">Post as</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice
              name={name}
              checked={!chosen}
              onSelect={() => {
                onChange('');
              }}
              onPicked={close}
              mark={myFace('h-10 w-10 rounded-[12px]')}
              title={myName}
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
                onPicked={close}
                mark={orgMark(organization, 'h-10 w-10 rounded-[12px] text-[0.62rem]')}
                title={organization.name}
                detail="Organization"
              />
            ))}
          </div>
        </fieldset>
      ) : null}
      {chosen ? (
        <p className="mt-1.5 text-[0.78125rem] text-grey leading-[1.45]">
          Members see {chosen.name} as the author, not your name.
        </p>
      ) : null}
    </div>
  );
}

function Choice({
  name,
  checked,
  onSelect,
  onPicked,
  mark,
  title,
  detail,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  /** A tap or click: the choice is made, so the list folds. */
  onPicked: () => void;
  mark: React.ReactNode;
  title: string;
  detail: string;
}) {
  return (
    // detail is 0 for the click a browser makes when arrow keys move between radios.
    // biome-ignore lint/a11y/useKeyWithClickEvents: keys fold the list with Enter or Escape (the fieldset).
    <label
      onClick={(event) => {
        if (event.detail === 0) return;
        // Chosen here: the list folds before the radio would hear the click.
        onSelect();
        onPicked();
      }}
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
