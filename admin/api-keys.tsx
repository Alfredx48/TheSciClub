import { useCallback, useEffect, useId, useState } from 'react';
import { useCanChange } from '@/routes/admin/can-change';
import { getSupabase } from './supabase';

/**
 * admin.thesciclub.com › Building › API keys (2026-12-17): a key lets an outside program reach a
 * chosen, narrow part of the club, a group chat or a room, read only or read and write. The first
 * is a scheduled agent that reads the feature requests and talks in one group chat.
 *
 * Decided with Ran: administrators only; each key posts as a bot of its own, under a name chosen
 * here with " (bot)" after it; a key is shown once and lasts a year. Every limit is in the
 * database (20261217230000), not here: this page only asks.
 */

type Kind = 'group_chat' | 'room';

interface Reach {
  kind: Kind;
  id: string;
  /** Null for a group chat the reader is not in: it is not named to them. */
  name: string | null;
  bot_in_chat: boolean;
  can_write: boolean;
}

interface ApiKey {
  id: string;
  name: string;
  bot_id: string;
  bot_name: string;
  shown_start: string;
  created_at: string;
  created_by_name: string | null;
  expires_at: string;
  expired: boolean;
  last_used_at: string | null;
  access: Reach[];
}

interface Choices {
  group_chats: { id: string; name: string; members: number }[];
  rooms: { id: string; name: string }[];
}

interface Made {
  key: string;
  bot_name: string;
}

/** An rpc's answer, typed as the function returns it. */
interface Answer<T> {
  data: T | null;
  error: { message: string } | null;
}

/** What each chosen chat or room is given, by `${kind}:${id}`. */
type Picked = Record<string, 'read' | 'write'>;

const HEADER = 'X-Club-Api-Key';

const BUTTON =
  'min-h-11 rounded-full bg-action px-5 font-bold text-[0.875rem] text-white disabled:opacity-40';
const QUIET =
  'min-h-11 rounded-full border border-line px-4 font-bold text-[0.8125rem] text-ink disabled:opacity-40';
const INPUT =
  'mt-1 min-h-11 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 font-normal text-[1rem] text-ink outline-none placeholder:text-grey/60 focus:border-emphasis';

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Los_Angeles',
  });
}

function moment(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  });
}

/** The bot's name as it will be shown: what was typed, " (bot)" once after it. */
export function botNameShown(typed: string): string {
  const bare = typed.replace(/\s*\(bot\)\s*$/i, '').trim();
  return bare ? `${bare} (bot)` : '';
}

/** The chosen chats and rooms, as admin_create_api_key takes them. */
export function accessOf(picked: Picked): { kind: Kind; id: string; can_write: boolean }[] {
  return Object.entries(picked).map(([key, level]) => {
    const split = key.indexOf(':');
    return {
      kind: key.slice(0, split) as Kind,
      id: key.slice(split + 1),
      can_write: level === 'write',
    };
  });
}

export function ApiKeysSection() {
  const canChange = useCanChange();
  if (!canChange) {
    return (
      <p className="pt-4 text-[0.875rem] text-ink2">
        Only the club’s administrators manage API keys.
      </p>
    );
  }
  return <Keys />;
}

function Keys() {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<Made | null>(null);

  const read = useCallback(async () => {
    const { data, error } = (await getSupabase().rpc('admin_api_keys')) as Answer<ApiKey[]>;
    if (error) {
      setProblem(error.message);
      return;
    }
    setProblem(null);
    setKeys(data ?? []);
  }, []);

  useEffect(() => {
    void read();
  }, [read]);

  return (
    <div className="flex flex-col gap-4 pt-3">
      <section aria-labelledby="api-keys-heading">
        <h2
          id="api-keys-heading"
          className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]"
        >
          API keys
        </h2>
        <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.5]">
          A key lets a program outside the club reach only the group chats and rooms you give it,
          read only or read and write. It posts as a bot of its own, marked “(bot)”. The key is
          shown once, when it is made, and lasts a year or until it is deleted.
        </p>
      </section>

      {made ? (
        <Shown
          made={made}
          onDone={() => {
            setMade(null);
          }}
        />
      ) : making ? (
        <MakeKey
          onCancel={() => {
            setMaking(false);
          }}
          onMade={(next) => {
            setMaking(false);
            setMade(next);
            void read();
          }}
        />
      ) : (
        <div>
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              setMaking(true);
            }}
          >
            New API key
          </button>
        </div>
      )}

      <h3 className="font-bold font-head text-[0.9375rem] text-ink">Active keys</h3>
      {problem ? (
        <p role="alert" className="text-[0.8125rem] text-destructive">
          Could not read the keys: {problem}
        </p>
      ) : keys === null ? (
        <p role="status" className="text-[0.8125rem] text-grey">
          Reading the keys…
        </p>
      ) : keys.length === 0 ? (
        <p className="rounded-[14px] border border-line bg-paper p-3 text-[0.8125rem] text-grey">
          No API keys yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Active API keys">
          {keys.map((key) => (
            <KeyCard key={key.id} apiKey={key} onDeleted={() => void read()} />
          ))}
        </ul>
      )}
    </div>
  );
}

function KeyCard({ apiKey, onDeleted }: { apiKey: ApiKey; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setProblem(null);
    const { error } = await getSupabase().rpc('admin_delete_api_key', { key: apiKey.id });
    setBusy(false);
    if (error) {
      setProblem(error.message);
      return;
    }
    onDeleted();
  };

  const chats = apiKey.access.some((each) => each.kind === 'group_chat');

  return (
    <li className="rounded-[14px] border border-line bg-paper p-3.5 text-[0.8125rem] leading-[1.5]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-bold font-head text-[0.9375rem] text-ink [overflow-wrap:anywhere]">
          {apiKey.name}
        </h3>
        {apiKey.expired ? (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-bold text-[0.75rem] text-destructive">
            Expired {day(apiKey.expires_at)}
          </span>
        ) : (
          <span className="text-[0.75rem] text-grey">Expires {day(apiKey.expires_at)}</span>
        )}
      </div>
      <p className="text-ink2">
        Posts as <b className="text-ink">{apiKey.bot_name}</b> ·{' '}
        <code className="text-[0.75rem]">{apiKey.shown_start}…</code>
      </p>
      <p className="text-[0.75rem] text-grey">
        Made {day(apiKey.created_at)}
        {apiKey.created_by_name ? ` by ${apiKey.created_by_name}` : ''} ·{' '}
        {apiKey.last_used_at ? `Last used ${moment(apiKey.last_used_at)}` : 'Never used'}
      </p>
      <ul className="mt-2 flex flex-col gap-1" aria-label={`What ${apiKey.name} reaches`}>
        {apiKey.access.map((each) => (
          <li key={`${each.kind}:${each.id}`} className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-grey">{each.kind === 'room' ? 'Room' : 'Group chat'}</span>
            <span className="font-bold text-ink">{each.name ?? 'A group chat you are not in'}</span>
            <span className="text-ink2">{each.can_write ? 'Read and write' : 'Read only'}</span>
            {each.bot_in_chat ? null : (
              <span className="text-[0.75rem] text-destructive">
                The bot was taken out, so the key no longer reaches it
              </span>
            )}
          </li>
        ))}
      </ul>
      {problem ? (
        <p role="alert" className="mt-2 text-destructive">
          {problem}
        </p>
      ) : null}
      {asking ? (
        <div className="mt-3 rounded-[11px] border border-destructive/40 bg-destructive/5 p-3">
          <p className="text-ink">
            The program using this key stops working at once
            {chats ? `, and ${apiKey.bot_name} leaves its group chats` : ''}. What it wrote stays.
            This can’t be undone.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              className="min-h-11 rounded-full bg-destructive px-4 font-bold text-[0.8125rem] text-white disabled:opacity-40"
              onClick={() => void remove()}
            >
              {busy ? 'Deleting…' : 'Delete the key'}
            </button>
            <button
              type="button"
              disabled={busy}
              className={QUIET}
              onClick={() => {
                setAsking(false);
              }}
            >
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="mt-2 min-h-11 font-semibold text-[0.8125rem] text-destructive underline underline-offset-2"
          onClick={() => {
            setAsking(true);
          }}
        >
          Delete…
        </button>
      )}
    </li>
  );
}

function MakeKey({ onCancel, onMade }: { onCancel: () => void; onMade: (made: Made) => void }) {
  const id = useId();
  const [choices, setChoices] = useState<Choices | null>(null);
  const [name, setName] = useState('');
  const [botName, setBotName] = useState('');
  const [picked, setPicked] = useState<Picked>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.resolve(getSupabase().rpc('admin_api_key_choices')).then((answer) => {
      const { data, error } = answer as Answer<Choices>;
      if (!live) return;
      if (error) setProblem(error.message);
      else setChoices(data);
    });
    return () => {
      live = false;
    };
  }, []);

  const shownName = botNameShown(botName);
  const chosen = Object.keys(picked).length;

  const make = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!name.trim()) {
      setProblem('Give the key a name.');
      return;
    }
    if (!shownName) {
      setProblem('Give the bot a name.');
      return;
    }
    if (chosen === 0) {
      setProblem('Choose at least one group chat or room.');
      return;
    }
    setBusy(true);
    setProblem(null);
    const { data, error } = (await getSupabase().rpc('admin_create_api_key', {
      key_name: name.trim(),
      bot_name: botName.trim(),
      access: accessOf(picked),
    })) as Answer<Made>;
    setBusy(false);
    if (error) {
      setProblem(error.message);
      return;
    }
    if (data) onMade({ key: data.key, bot_name: data.bot_name });
  };

  const choose = (key: string, level: 'none' | 'read' | 'write') => {
    setPicked((was) => {
      const next: Picked = {};
      for (const [each, given] of Object.entries(was)) if (each !== key) next[each] = given;
      if (level !== 'none') next[key] = level;
      return next;
    });
  };

  return (
    <form
      aria-labelledby={`${id}-heading`}
      className="rounded-[14px] border border-line bg-paper p-3.5 text-[0.8125rem]"
      onSubmit={(event) => void make(event)}
    >
      <h3 id={`${id}-heading`} className="font-bold font-head text-[0.9375rem] text-ink">
        New API key
      </h3>
      <label className="mt-3 block font-bold text-ink">
        Key name
        <span className="block font-normal text-grey">
          What the key is for. Only administrators see it.
        </span>
        <input
          className={INPUT}
          maxLength={80}
          value={name}
          placeholder="e.g. Feature request agent"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <label className="mt-3 block font-bold text-ink">
        Bot name
        <span className="block font-normal text-grey">
          The name members see on everything the bot writes. “(bot)” is added after it.
        </span>
        <input
          className={INPUT}
          maxLength={40}
          value={botName}
          placeholder="e.g. Feature helper"
          onChange={(event) => {
            setBotName(event.target.value);
          }}
        />
      </label>
      {shownName ? (
        <p className="mt-1 text-ink2">
          Posts as <b className="text-ink">{shownName}</b>
        </p>
      ) : null}

      {choices === null ? (
        problem ? null : (
          <p role="status" className="mt-3 text-grey">
            Reading your group chats and the rooms…
          </p>
        )
      ) : (
        <>
          <Pick
            legend="Group chats"
            hint="Only group chats you are in. The bot joins each one, and everyone in the chat sees the bot there."
            empty="You are in no group chat a key can be given."
            options={choices.group_chats.map((chat) => ({
              key: `group_chat:${chat.id}`,
              label: chat.name,
              detail: `${String(chat.members)} member${chat.members === 1 ? '' : 's'}`,
            }))}
            picked={picked}
            onChoose={choose}
          />
          <Pick
            legend="Rooms"
            hint="All of a room’s topics, new ones included."
            empty="No room is open."
            options={choices.rooms.map((room) => ({
              key: `room:${room.id}`,
              label: room.name,
              detail: null,
            }))}
            picked={picked}
            onChoose={choose}
          />
        </>
      )}

      {problem ? (
        <p role="alert" className="mt-3 text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={busy || choices === null} className={BUTTON}>
          {busy ? 'Making the key…' : 'Make the key'}
        </button>
        <button type="button" disabled={busy} className={QUIET} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Pick({
  legend,
  hint,
  empty,
  options,
  picked,
  onChoose,
}: {
  legend: string;
  hint: string;
  empty: string;
  options: { key: string; label: string; detail: string | null }[];
  picked: Picked;
  onChoose: (key: string, level: 'none' | 'read' | 'write') => void;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="font-bold text-ink">{legend}</legend>
      <p className="text-grey">{hint}</p>
      {options.length === 0 ? (
        <p className="mt-1 text-grey">{empty}</p>
      ) : (
        <ul className="mt-1.5 overflow-hidden rounded-[11px] border border-line">
          {options.map((option) => (
            <li
              key={option.key}
              className="flex flex-wrap items-center justify-between gap-2 border-line border-b px-3 py-1.5 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="font-bold text-ink [overflow-wrap:anywhere]">{option.label}</span>
                {option.detail ? <span className="text-grey"> · {option.detail}</span> : null}
              </span>
              <select
                aria-label={`What the key can do in ${option.label}`}
                className="min-h-11 rounded-[9px] border border-line bg-paper px-2 text-[0.8125rem] text-ink"
                value={picked[option.key] ?? 'none'}
                onChange={(event) => {
                  onChoose(option.key, event.target.value as 'none' | 'read' | 'write');
                }}
              >
                <option value="none">No access</option>
                <option value="read">Read only</option>
                <option value="write">Read and write</option>
              </select>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

/** The key, once. Then only its first characters are ever shown again. */
function Shown({ made, onDone }: { made: Made; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
  const host = url.replace(/^https?:\/\//, '').replace(/\/$/, '');

  return (
    <section
      aria-labelledby="api-key-shown-heading"
      className="rounded-[14px] border border-gold-dp bg-gold-lt p-3.5 text-[0.8125rem] leading-[1.5]"
    >
      <h3 id="api-key-shown-heading" className="font-bold font-head text-[0.9375rem] text-ink">
        Copy the key now
      </h3>
      <p className="text-ink">
        This is the only time it is shown. Only a fingerprint of it is kept, so if it is lost,
        delete it and make another. It posts as <b>{made.bot_name}</b>.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 select-all rounded-[9px] border border-line bg-paper px-2.5 py-2 text-[0.75rem] text-ink [overflow-wrap:anywhere]">
          {made.key}
        </code>
        <button
          type="button"
          className={QUIET}
          onClick={() => {
            void navigator.clipboard.writeText(made.key).then(() => {
              setCopied(true);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="mt-3 font-bold text-ink">How a program uses it</p>
      <p className="text-ink2">
        Send it in the <code>{HEADER}</code> header to{' '}
        <code>{host || 'the club’s Supabase host'}</code>, with the project’s public key as{' '}
        <code>apikey</code>, and POST to <code>/rest/v1/rpc/api_whoami</code> to see what it
        reaches. In a cloud environment, save it as a network secret for that host with the header
        name <code>{HEADER}</code>, so the program never sees it. Not as Authorization: that header
        is read as a sign-in.
      </p>
      <button type="button" className={`${BUTTON} mt-3`} onClick={onDone}>
        I’ve saved it
      </button>
    </section>
  );
}
