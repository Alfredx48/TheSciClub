import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { SegmentPills } from '@/components/segment-pills';
import { useAnnounce } from '@/lib/announce';
import { cn } from '@/lib/utils';
import { useCanChange } from '@/routes/admin/can-change';
import { ReasonField, SmallButton } from '@/routes/admin/controls';
import {
  approveDrafts,
  correctDraft,
  type DraftField,
  type DraftFields,
  type DraftPart,
  draftPart,
  type EventDraft,
  fetchEventDrafts,
  fetchListChecks,
  groupDrafts,
  type ListCheck,
  matchDraft,
  samePlace,
} from '@/routes/admin/event-drafts';

const ZONE = 'America/Los_Angeles';
const SOURCE: Record<string, string> = {
  borp: 'BORP’s calendar',
  'shared-adventures': 'Shared Adventures’ calendar',
  paracliffhangers: 'ParaCliffHangers’ page',
  hub: 'Adaptive Rec Hub',
};
const PARTS: readonly (readonly [DraftPart, string, string])[] = [
  ['look', 'Needs a look', 'Nothing needs a look.'],
  ['new', 'New', 'No new events.'],
  ['changed', 'Changed', 'Nothing changed.'],
  ['missing', 'Missing', 'Every event is still on its calendar.'],
  ['copies', 'Copies', 'No copies.'],
  ['approved', 'Approved', 'Nothing approved yet.'],
];
const FIELDS: readonly (readonly [DraftField, string])[] = [
  ['start_time', 'Starts'],
  ['end_time', 'Ends'],
  ['location', 'Place'],
  ['title', 'Name'],
  ['registration_url', 'Sign-up link'],
];

const dayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
const clockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hour: 'numeric',
  minute: '2-digit',
});
const dayOf = (at: string) => dayFormat.format(new Date(at));

function hours({ start_time, end_time }: DraftFields) {
  const from = clockFormat.format(new Date(start_time));
  return end_time ? `${from} – ${clockFormat.format(new Date(end_time))}` : from;
}
const whenOf = (event: DraftFields) => `${dayOf(event.start_time)}, ${hours(event)}`;
/** Empty, not only missing, is online: the events members see keep it as ''. */
const placeOf = ({ location }: DraftFields) =>
  location === undefined || location === null || location === '' ? 'Online' : location;
const INPUT =
  'mt-1 min-h-[44px] w-full rounded-[10px] border-[1.6px] border-line bg-paper px-2.5 py-1.5 font-normal text-[0.875rem] text-ink outline-none focus:border-emphasis';

const LINK =
  'inline-flex min-h-[44px] items-center px-1 font-semibold text-[0.8125rem] text-emphasis underline';

/** Another version of the same event beside this one, what differs in bold. */
function Beside({ label, event, than }: { label: string; event: DraftFields; than: DraftFields }) {
  const moved = Date.parse(event.start_time) !== Date.parse(than.start_time);
  const elsewhere = !samePlace(event.location, than.location);
  return (
    <div className="mt-2 rounded-[10px] bg-tint px-2.5 py-2 text-[0.8125rem] text-ink2 leading-[1.45]">
      <p className="font-bold text-[0.75rem] text-grey">{label}</p>
      <p>{event.title}</p>
      <p className={cn(moved && 'font-bold text-ink')}>{whenOf(event)}</p>
      <p className={cn(elsewhere && 'font-bold text-ink')}>{placeOf(event)}</p>
    </div>
  );
}

/** What the import may have missed: events on a source and not here, or here and not there. */
function MissedNote({ checks }: { checks: ListCheck[] }) {
  const found = [
    ['On the source, but not here', checks.flatMap((c) => c.missing.map((f) => [c, f] as const))],
    ['Here, but not on the source', checks.flatMap((c) => c.extra.map((f) => [c, f] as const))],
  ] as const;
  const [oldest] = checks.map((check) => check.checked_at).sort();
  if (!oldest) return null;
  if (found.every(([, list]) => list.length === 0)) {
    return (
      <p className="mt-1 text-[0.8125rem] text-grey leading-[1.45]">
        No missed events found, {dayOf(oldest)}.
      </p>
    );
  }
  return (
    <div className="mt-2.5 rounded-[14px] border border-gold-dp bg-gold-lt p-3.5 text-[0.8125rem] text-ink leading-[1.45]">
      {found.map(([label, list]) =>
        list.length > 0 ? (
          <div key={label} className="mb-2.5">
            <h3 className="font-bold font-head text-[0.9375rem]">{label}</h3>
            <ul className="mt-1 flex flex-col gap-1.5">
              {list.map(([check, { what, when }]) => (
                <li key={`${check.source} ${what} ${when}`}>
                  <span className="font-bold">{what}</span>, {when}
                  <span className="block text-ink2">{SOURCE[check.source] ?? check.source}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <p className="text-ink2">Found by the agent. The import’s code may need a fix.</p>
    </div>
  );
}

function CorrectForm({
  group,
  busy,
  onSave,
}: {
  group: EventDraft[];
  busy: boolean;
  onSave: (draft: string, field: DraftField, value: string, reason: string) => void;
}) {
  const [chosen, setChosen] = useState(group[0]?.id ?? '');
  const [field, setField] = useState<DraftField>('start_time');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const timed = field === 'start_time' || field === 'end_time';
  const id = `draft-${group[0]?.id}`;
  return (
    <form
      className="mt-2.5 border-line border-t pt-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) onSave(chosen, field, value.trim(), reason);
      }}
    >
      <p className="text-[0.8125rem] text-grey">
        Changes one date only. The import keeps your value.
      </p>
      {group.length > 1 ? (
        <label htmlFor={`${id}-date`} className="mt-2 block font-bold text-[0.75rem] text-ink">
          Which date
          <select
            id={`${id}-date`}
            value={chosen}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
            className={INPUT}
          >
            {group.map((draft) => (
              <option key={draft.id} value={draft.id}>
                {dayOf(draft.now.start_time)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label htmlFor={`${id}-field`} className="mt-2 block font-bold text-[0.75rem] text-ink">
        What is wrong
        <select
          id={`${id}-field`}
          value={field}
          onChange={(event) => {
            setField(event.target.value as DraftField);
            setValue('');
          }}
          className={INPUT}
        >
          {FIELDS.map(([name, label]) => (
            <option key={name} value={name}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={`${id}-value`} className="mt-2 block font-bold text-[0.75rem] text-ink">
        {timed ? 'The right date and time (Pacific)' : 'The right value'}
        <input
          id={`${id}-value`}
          type={timed ? 'datetime-local' : field === 'registration_url' ? 'url' : 'text'}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          className={INPUT}
        />
      </label>
      <ReasonField
        id={`${id}-reason`}
        value={reason}
        onChange={setReason}
        label="How you know (optional)"
        placeholder="Their website says so"
      />
      <div className="mt-2.5">
        <SmallButton type="submit" disabled={busy || !value.trim()}>
          Save
        </SmallButton>
      </div>
    </form>
  );
}

function DraftCard({
  group,
  original,
  anyPublished,
  busy,
  act,
}: {
  group: EventDraft[];
  original: EventDraft | null;
  anyPublished: boolean;
  busy: boolean;
  act: (
    work: () => Promise<{ ok: true } | { ok: false; error: string }>,
    said: string,
  ) => Promise<boolean>;
}) {
  const canChange = useCanChange();
  const [wrong, setWrong] = useState(false);
  const [first] = group;
  if (!first) return null;
  const { now, corrections, check_result: check } = first;
  const links = [
    [now.program_page, 'Program page'],
    [now.url, first.source === 'hub' ? 'Hub page' : 'Event page'],
    [now.registration_url, 'Sign-up page'],
  ] as const;
  const { event } = first;
  const differs =
    event &&
    (event.title !== now.title ||
      Date.parse(event.start_time) !== Date.parse(now.start_time) ||
      !samePlace(event.location, now.location));
  const ids = group.map((draft) => draft.id);
  const kept = Object.entries(corrections);
  const labels = [
    SOURCE[first.source] ?? first.source,
    now.members_only ? 'BORP membership required' : null,
    now.status === 'cancelled' ? 'Cancelled' : null,
    now.status === 'closed' ? 'Closed to sign-ups' : null,
    first.checked_at ? null : 'Not checked',
    anyPublished && !event && !original && now.status !== 'cancelled'
      ? 'Not on the calendar'
      : null,
    first.source === 'hub' && !first.same_as ? 'Only on the hub' : null,
  ].filter(Boolean);

  return (
    <li className="rounded-[14px] border border-line bg-paper p-3.5">
      <h3 className="font-bold font-head text-[0.9375rem] text-ink">{now.title}</h3>
      <p className="mt-0.5 text-[0.75rem] text-grey">{labels.join(' · ')}</p>
      <p className="mt-1.5 text-[0.875rem] text-ink">
        {group.length === 1 ? whenOf(now) : `${hours(now)}, ${group.length} dates`}
      </p>
      {group.length > 1 ? (
        <p className="text-[0.8125rem] text-ink2 leading-[1.45]">
          {group.map((draft) => dayOf(draft.now.start_time)).join(' · ')}
        </p>
      ) : null}
      <p className="text-[0.875rem] text-ink">{placeOf(now)}</p>
      {now.description ? (
        <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-[0.8125rem] text-ink2 leading-[1.45]">
          {now.description}
        </p>
      ) : null}
      {check?.note ? (
        <p className="mt-2 rounded-[10px] border border-gold-dp bg-gold-lt px-2.5 py-2 text-[0.8125rem] text-ink leading-[1.45]">
          {check.note}
        </p>
      ) : null}
      {kept.map(([field, correction]) =>
        correction && field !== 'description' ? (
          <p key={field} className="mt-2 text-[0.8125rem] text-ink2 leading-[1.45]">
            {correction.by === 'person' ? 'Corrected by a person' : 'Corrected by the agent'}:{' '}
            {FIELDS.find(([name]) => name === field)?.[1] ?? 'Status'}
            {correction.why ? `, “${correction.why}”` : ''}
          </p>
        ) : null,
      )}
      {original ? (
        <Beside
          label={SOURCE[original.source] ?? original.source}
          event={original.now}
          than={now}
        />
      ) : differs ? (
        <Beside label="Members see today" event={event} than={now} />
      ) : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {canChange && first.match === 'maybe' ? (
          <>
            <SmallButton
              disabled={busy}
              onClick={() =>
                void act(() => matchDraft(first.id, true), 'Marked as the same event.')
              }
            >
              Same event
            </SmallButton>
            <SmallButton
              disabled={busy}
              onClick={() => void act(() => matchDraft(first.id, false), 'Marked as different.')}
            >
              Different events
            </SmallButton>
          </>
        ) : null}
        {canChange ? (
          <>
            <SmallButton
              disabled={busy}
              onClick={() =>
                void act(
                  () => approveDrafts(ids, !first.approved),
                  first.approved ? 'Taken back.' : 'Approved.',
                )
              }
            >
              {first.approved
                ? 'Take back approval'
                : group.length > 1
                  ? `Approve all ${group.length}`
                  : 'Approve'}
            </SmallButton>
            <SmallButton
              aria-expanded={wrong}
              onClick={() => {
                setWrong(!wrong);
              }}
            >
              Correct it
            </SmallButton>
          </>
        ) : null}
        <div className="flex flex-wrap gap-x-2">
          {event ? (
            <Link to={`/events/${event.id}`} className={LINK}>
              View event
            </Link>
          ) : null}
          {links.map(([href, label]) =>
            href ? (
              <a key={label} href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
                {label}
              </a>
            ) : null,
          )}
        </div>
      </div>
      {wrong ? (
        <CorrectForm
          group={group}
          busy={busy}
          onSave={(draft, field, value, reason) =>
            void act(() => correctDraft(draft, field, value, reason), 'Saved.').then((saved) => {
              if (saved) setWrong(false);
            })
          }
        />
      ) : null}
    </li>
  );
}

/**
 * Admin → New events: what the new import read from the organizers' own calendars,
 * and the hub's copies of them, for a person to compare. Members see none of it until its
 * source is switched on (20261230020000); then the checked ones are on the calendar.
 */
export function EventDraftsSection() {
  const announce = useAnnounce();
  const [drafts, setDrafts] = useState<EventDraft[] | null>(null);
  const [checks, setChecks] = useState<ListCheck[]>([]);
  const [part, setPart] = useState<DraftPart>('look');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [result, listed] = await Promise.all([fetchEventDrafts(), fetchListChecks()]);
    if (result.ok) setDrafts(result.drafts);
    if (listed.ok) setChecks(listed.checks);
    setError(result.ok ? (listed.ok ? null : listed.error) : result.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const parts = useMemo(() => {
    const byPart = new Map<DraftPart, EventDraft[]>(PARTS.map(([name]) => [name, []]));
    for (const draft of drafts ?? []) byPart.get(draftPart(draft))?.push(draft);
    return byPart;
  }, [drafts]);
  const byId = useMemo(() => new Map((drafts ?? []).map((draft) => [draft.id, draft])), [drafts]);

  async function act(
    work: () => Promise<{ ok: true } | { ok: false; error: string }>,
    said: string,
  ) {
    setBusy(true);
    const result = await work();
    if (result.ok) {
      announce(said);
      await load();
    } else setError(result.error);
    setBusy(false);
    return result.ok;
  }

  const anyPublished = (drafts ?? []).some((draft) => draft.published);
  const groups = groupDrafts(parts.get(part) ?? []);
  return (
    <section aria-labelledby="event-drafts-title">
      <h2 id="event-drafts-title" className="font-bold font-head text-[1rem] text-ink">
        New events
      </h2>
      <p className="mt-1 text-[0.8125rem] text-grey leading-[1.45]">
        Read from the organizers’ own calendars and Adaptive Rec Hub.{' '}
        {anyPublished ? 'Once checked, they go on the calendar.' : 'Members don’t see these yet.'}
      </p>
      <MissedNote checks={checks} />
      <SegmentPills
        segments={PARTS.map(
          ([name, label]) => [name, `${label} ${parts.get(name)?.length ?? 0}`] as const,
        )}
        value={part}
        onChange={setPart}
      />
      {error ? (
        <p
          role="alert"
          className="mb-2 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
        >
          {error}
        </p>
      ) : null}
      {drafts === null && !error ? (
        <p className="py-6 text-center text-[0.875rem] text-grey">Loading the new events…</p>
      ) : null}
      {drafts && groups.length === 0 ? (
        <p className="py-6 text-center text-[0.875rem] text-grey">
          {PARTS.find(([name]) => name === part)?.[2]}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2.5">
        {groups.map((group) => (
          <DraftCard
            key={group[0]?.id}
            group={group}
            original={byId.get(group[0]?.same_as ?? '') ?? null}
            anyPublished={anyPublished}
            busy={busy}
            act={act}
          />
        ))}
      </ul>
    </section>
  );
}
