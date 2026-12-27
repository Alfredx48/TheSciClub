import { useEffect, useId, useMemo, useState } from 'react';
import { MemberChipsField } from '@/components/member-chips-field';
import { describeThrown } from '@/lib/describe-error';
import {
  type ConnectionGroup,
  connectMembers,
  fetchConnectionGroups,
  INTRODUCTION_NOTE_MAX,
  INTRODUCTION_NOTE_WARN,
} from '@/lib/introductions';
import type { MentionCandidate } from '@/lib/mentions';
import { matchesSearch } from '@/lib/search';
import { cn } from '@/lib/utils';
import { useConnectableMembers } from '@/routes/peers/connect-fields';

/**
 * Connecting members (the owner, 2026-11-06): two or more into a new group
 * they can name, or one or more into a group the connector already has. The
 * same form on a profile's Introduce sheet and on Stats & controls.
 * From an existing group, a new group with its members is the default
 * (the owner, 2026-11-09); adding into the group itself is the other choice.
 * A new group's name is required, never made up from its members (the
 * owner, 2026-11-10); connect_members still names one for older app builds.
 */

const GROUP_NAME_MAX = 60;
/** Past this many groups, a search above the list. */
const GROUPS_BEFORE_SEARCH = 6;

type Where = 'new' | 'existing';

export interface Connected {
  /** "Ana, Bo and Cass are connected in “Saturday riders”." */
  summary: string;
  threadId: string;
  /** The connector is in the conversation, so it can be opened. */
  canOpen: boolean;
}

/** "Ana", "Ana and Bo", "Ana, Bo and Cass". */
export function listNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function useConnectForm(locked?: { id: string; displayName: string }) {
  const members = useConnectableMembers();
  const [people, setPeople] = useState<MentionCandidate[]>([]);
  const [where, setWhere] = useState<Where>('new');
  const [name, setName] = useState('');
  const [groups, setGroups] = useState<ConnectionGroup[] | null>(null);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [copy, setCopy] = useState(true);
  const [note, setNote] = useState('');
  const [join, setJoin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  // `reload` is read so a group just started is listed at once.
  useEffect(() => {
    let live = true;
    if (reload < 0) return;
    void fetchConnectionGroups().then((result) => {
      if (!live) return;
      if (result.ok) setGroups(result.value);
      else setGroupsError(result.error);
    });
    return () => {
      live = false;
    };
  }, [reload]);

  // The profile's member first, with whatever the members read knows of them.
  const lockedPerson = useMemo<MentionCandidate | null>(() => {
    if (!locked) return null;
    return (
      members?.find((m) => m.id === locked.id) ?? {
        id: locked.id,
        displayName: locked.displayName,
        username: '',
        photoPath: null,
        photoAlt: null,
      }
    );
  }, [locked, members]);
  const everyone = lockedPerson ? [lockedPerson, ...people] : people;
  const group = groups?.find((g) => g.id === groupId) ?? null;
  const copying = where === 'existing' && copy;
  // Joining is only for when the group is started (20261227230000).
  const adding = where === 'existing' && !copy;
  const alreadyIn = adding && group?.mine === true;

  const missing =
    where === 'new' && everyone.length < 2
      ? everyone.length === 0
        ? 'Choose at least two people.'
        : 'Choose one more person.'
      : where === 'existing' && everyone.length < 1
        ? 'Choose who to add.'
        : where === 'existing' && !group
          ? 'Choose a group.'
          : (where === 'new' || copying) && name.trim() === ''
            ? 'Name the group.'
            : note.trim() === ''
              ? 'Write a note to them.'
              : note.length > INTRODUCTION_NOTE_MAX
                ? 'Shorten the note.'
                : null;

  async function submit(): Promise<Connected | null> {
    if (busy || missing) return null;
    setBusy(true);
    setFailure(null);
    try {
      const result = await connectMembers({
        people: everyone.map((p) => p.id),
        note,
        join: adding ? false : join,
        groupId: where === 'existing' ? groupId : null,
        name: where === 'existing' && !copy ? '' : name,
        copy: copying,
      });
      if (!result.ok) {
        setFailure(result.error);
        return null;
      }
      const names = listNames(everyone.map((p) => p.displayName));
      const groupName = adding ? (group?.name ?? '') : name.trim();
      const done: Connected = {
        summary: adding
          ? `${names} ${everyone.length === 1 ? 'was' : 'were'} added to “${groupName}”.`
          : copying
            ? `${names} ${everyone.length === 1 ? 'is' : 'are'} connected with “${group?.name ?? ''}” in a new group, “${groupName}”.`
            : `${names} are connected in “${groupName}”.`,
        threadId: result.value,
        canOpen: alreadyIn || (join && !adding),
      };
      setPeople([]);
      setName('');
      setNote('');
      setJoin(false);
      setGroupId(null);
      setCopy(true);
      setReload((n) => n + 1);
      return done;
    } catch (e) {
      setFailure(describeThrown(e, 'Could not connect them.'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return {
    members,
    lockedPerson,
    people,
    setPeople,
    everyone,
    where,
    setWhere,
    name,
    setName,
    groups,
    groupsError,
    groupId,
    setGroupId,
    group,
    copy,
    setCopy,
    copying,
    adding,
    alreadyIn,
    note,
    setNote,
    join,
    setJoin,
    busy,
    failure,
    missing,
    submit,
    actionLabel: busy
      ? 'Connecting…'
      : where === 'existing' && !copy
        ? 'Add to the group'
        : copying
          ? 'Start the new group'
          : 'Connect them',
  };
}

export type ConnectForm = ReturnType<typeof useConnectForm>;

/** Everything above the button. */
export function ConnectFields({ form }: { form: ConnectForm }) {
  const twoOnly = form.where === 'new' && form.everyone.length === 2;
  return (
    <>
      <PeoplePicker form={form} />
      <WhereChoice form={form} />
      <NoteField
        form={form}
        label={twoOnly ? 'A note to both of them' : 'A note to everyone'}
        hint={
          form.where === 'existing'
            ? `Why they might like to meet. Everyone in the ${form.copy ? 'new ' : ''}group will read it, so leave out health details.`
            : twoOnly
              ? 'Why they might like to meet. Both will read it, so leave out health details.'
              : 'Why they might like to meet. They will all read it, so leave out health details.'
        }
      />
      {form.adding ? (
        form.group && !form.alreadyIn ? (
          <p className="mt-3 text-[0.8125rem] text-grey leading-[1.45]">
            You stay out of the group, and can still add people to it later.
          </p>
        ) : null
      ) : (
        <>
          <label className="mt-3 flex min-h-[44px] items-center gap-2.5 text-[0.9375rem] text-ink">
            <input
              type="checkbox"
              checked={form.join}
              onChange={(e) => {
                form.setJoin(e.target.checked);
              }}
              className="h-5 w-5 flex-none"
            />
            Join the conversation yourself
          </label>
          <p className="text-[0.8125rem] text-grey leading-[1.45]">
            {form.copying
              ? form.join
                ? 'A new group opens with its members and the people you chose, with a line saying you connected them, and your note. You will be in it too.'
                : 'A new group opens with its members and the people you chose, with a line saying you connected them, and your note. You stay out of it.'
              : form.join
                ? 'A group opens right away, with a line saying you connected them, and your note. You will be in it too.'
                : 'A group opens right away, with a line saying you connected them, and your note. Only they will be in it, and you can add people to it later.'}
          </p>
        </>
      )}
      {form.failure ? (
        <p
          role="alert"
          className="mt-3 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.875rem] text-destructive leading-[1.45]"
        >
          {form.failure}
        </p>
      ) : null}
    </>
  );
}

/** What is still needed, under a button that cannot be pressed yet. */
export function ConnectMissing({ form, className }: { form: ConnectForm; className?: string }) {
  if (!form.missing) return null;
  return (
    <p role="status" className={cn('text-[0.8125rem] text-grey', className)}>
      {form.missing}
    </p>
  );
}

function PeoplePicker({ form }: { form: ConnectForm }) {
  return (
    <MemberChipsField
      label="Who are you introducing?"
      hint={
        form.everyone.length === 0
          ? 'Search for each person and tap to add them.'
          : `${form.everyone.length} chosen. Add as many as you like.`
      }
      members={form.members}
      chosen={form.everyone}
      // The locked member stays first; the rest are what can change.
      onChange={(next) => {
        form.setPeople(next.filter((p) => p.id !== form.lockedPerson?.id));
      }}
      lockedId={form.lockedPerson?.id ?? null}
    />
  );
}

function WhereChoice({ form }: { form: ConnectForm }) {
  const nameId = useId();
  const groupSearchId = useId();
  const [typed, setTyped] = useState('');
  const groups = form.groups ?? [];
  const words = typed.trim().toLowerCase();
  const shown = words ? groups.filter((g) => matchesSearch(g.name, words)) : groups;

  return (
    <fieldset className="mt-5">
      <legend className="font-bold text-[0.9375rem]">Where should they meet?</legend>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {(
          [
            ['new', 'New group', 'You name it'],
            ['existing', 'Existing group', 'One you have'],
          ] as const
        ).map(([value, title, detail]) => (
          <label
            key={value}
            className={cn(
              'flex min-h-[64px] cursor-pointer flex-col justify-center rounded-[12px] border-2 px-3 py-2',
              form.where === value ? 'border-emphasis bg-tint' : 'border-line bg-paper',
            )}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name={`${nameId}-where`}
                value={value}
                checked={form.where === value}
                onChange={() => {
                  form.setWhere(value);
                }}
                className="h-[18px] w-[18px] flex-none"
              />
              <span className="font-bold text-[0.9375rem] text-ink">{title}</span>
            </span>
            <span className="mt-0.5 pl-[26px] text-[0.8125rem] text-grey">{detail}</span>
          </label>
        ))}
      </div>

      {form.where === 'new' ? (
        <GroupNameField form={form} />
      ) : form.groups === null ? (
        <p className="mt-3 text-[0.875rem] text-grey">
          {form.groupsError ?? 'Loading your groups…'}
        </p>
      ) : groups.length === 0 ? (
        <p className="mt-3 rounded-[11px] bg-tint px-3 py-2.5 text-[0.875rem] text-ink2 leading-[1.45]">
          You have no groups yet. A group you start here is kept, so you can add people to it next
          time.
        </p>
      ) : (
        <div className="mt-3">
          {groups.length > GROUPS_BEFORE_SEARCH ? (
            <>
              <label htmlFor={groupSearchId} className="sr-only">
                Search your groups
              </label>
              <input
                id={groupSearchId}
                type="search"
                autoComplete="off"
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                }}
                placeholder="Search your groups"
                className="mb-2 min-h-[44px] w-full rounded-[11px] border border-line bg-paper px-3 text-[1rem] text-ink"
              />
            </>
          ) : null}
          <ul
            aria-label="Your groups"
            className="max-h-[260px] overflow-y-auto rounded-[12px] border border-line"
          >
            {shown.map((g) => (
              <li key={g.id} className="border-line border-b last:border-b-0">
                <label className="flex min-h-[52px] cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-tint">
                  <input
                    type="radio"
                    name={`${nameId}-group`}
                    checked={form.groupId === g.id}
                    onChange={() => {
                      form.setGroupId(g.id);
                    }}
                    className="h-[18px] w-[18px] flex-none"
                  />
                  <span className="min-w-0">
                    <span className="block font-bold text-[0.9375rem] text-ink">{g.name}</span>
                    <span className="block text-[0.8125rem] text-grey">
                      {g.members === 1 ? '1 member' : `${g.members} members`} ·{' '}
                      {g.mine ? 'You’re in it' : 'You started it'}
                    </span>
                  </span>
                </label>
              </li>
            ))}
            {shown.length === 0 ? (
              <li className="px-3 py-3 text-[0.875rem] text-grey">No group matches that.</li>
            ) : null}
          </ul>
          {form.group ? <CopyChoice form={form} /> : null}
        </div>
      )}
    </fieldset>
  );
}

/** From an existing group: a new group with its members, or into the group itself. */
function CopyChoice({ form }: { form: ConnectForm }) {
  const id = useId();
  const choices = [
    [
      true,
      'A new group with its members',
      `Everyone in “${form.group?.name ?? ''}” and the people you chose. “${form.group?.name ?? ''}” stays as it is.`,
    ],
    [false, 'Add them to this group', 'They join the conversation and can read its history.'],
  ] as const;
  return (
    <fieldset className="mt-3">
      <legend className="font-semibold text-[0.875rem] text-ink">How?</legend>
      <div className="mt-1.5 space-y-2">
        {choices.map(([value, title, detail]) => (
          <label
            key={title}
            className={cn(
              'flex min-h-[52px] cursor-pointer items-start gap-2.5 rounded-[12px] border-2 px-3 py-2',
              form.copy === value ? 'border-emphasis bg-tint' : 'border-line bg-paper',
            )}
          >
            <input
              type="radio"
              name={`${id}-copy`}
              checked={form.copy === value}
              onChange={() => {
                form.setCopy(value);
              }}
              className="mt-0.5 h-[18px] w-[18px] flex-none"
            />
            <span className="min-w-0">
              <span className="block font-bold text-[0.9375rem] text-ink">{title}</span>
              <span className="block text-[0.8125rem] text-grey leading-[1.45]">{detail}</span>
            </span>
          </label>
        ))}
      </div>
      {form.copy ? <GroupNameField form={form} /> : null}
    </fieldset>
  );
}

function GroupNameField({ form }: { form: ConnectForm }) {
  const nameId = useId();
  const nameHintId = useId();
  return (
    <div className="mt-3">
      <label htmlFor={nameId} className="block font-semibold text-[0.875rem] text-ink">
        Group name
      </label>
      <input
        id={nameId}
        value={form.name}
        maxLength={GROUP_NAME_MAX}
        aria-describedby={nameHintId}
        onChange={(e) => {
          form.setName(e.target.value);
        }}
        required
        aria-required="true"
        placeholder="Saturday riders"
        className="mt-1.5 min-h-[48px] w-full rounded-[11px] border border-line bg-paper px-3 text-[1rem] text-ink"
      />
      <p id={nameHintId} className="mt-1 text-[0.8125rem] text-grey leading-[1.45]">
        Everyone in it sees this name. It is kept, so you can add people to it next time.
      </p>
    </div>
  );
}

function NoteField({ form, label, hint }: { form: ConnectForm; label: string; hint: string }) {
  const noteId = useId();
  const hintId = useId();
  const left = INTRODUCTION_NOTE_MAX - form.note.length;
  return (
    <>
      <label htmlFor={noteId} className="mt-5 block font-bold text-[0.9375rem]">
        {label}
      </label>
      <p id={hintId} className="mt-0.5 text-[0.8125rem] text-grey leading-[1.45]">
        {hint}{' '}
        {left < 0
          ? `${-left} characters over.`
          : left <= INTRODUCTION_NOTE_WARN
            ? `${left} characters left.`
            : null}
      </p>
      <textarea
        id={noteId}
        value={form.note}
        onChange={(e) => {
          form.setNote(e.target.value);
        }}
        aria-describedby={hintId}
        aria-invalid={left < 0 || undefined}
        rows={4}
        className="mt-1.5 w-full rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[1rem] text-ink"
      />
    </>
  );
}
