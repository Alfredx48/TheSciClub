import {
  FolderOpen,
  Mail,
  MessageCircle,
  MessageSquare,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openDirect, sendMessage } from '@/lib/chat/threads';
import { displayPhone } from '@/lib/event-phone';
import { cn } from '@/lib/utils';
import {
  FIRST_NAME,
  fillMessage,
  firstName,
  MY_NAME,
  PROFILE_LINK,
} from '@/routes/peers/mentor-ask-email';
import {
  CLUB_OPEN,
  deleteSavedMessage,
  fetchSavedMessages,
  type OpenMessage,
  type SavedMessage,
  saveMessage,
  startingMessage,
} from '@/routes/peers/saved-messages';

/**
 * Create email's editor, on a member's page (the owner, 2026-12-03): the
 * subject and the message, written as the club's own or the one this
 * administrator saved last, to change before it goes. Open picks another
 * saved message. Create email opens the administrator's mail app with it, as
 * before; Send in the app sends it to the member as a direct message from
 * them, so the member is notified, or emailed that they have a message when
 * nothing of theirs can be notified (20261202160000). Either, with the words
 * changed, first asks whether to save them, by name, for future emails
 * (20261203100000). The names and the link stay {first name}, {my name} and
 * {profile link} here and are filled in for the member as it goes.
 *
 * Create SMS text (2026-12-03) opens the administrator’s Messages app with the
 * message, without the subject, to the number the member signs in with. A
 * member with no address has no Create email and no subject to write.
 */

/** A direct message holds at most this many characters (chat_messages_check). */
const MESSAGE_MAX = 4000;

type Then = 'email' | 'text' | 'app';

const FIELD =
  'mt-1.5 w-full rounded-xl border-[1.6px] border-line bg-paper px-3 py-2.5 text-[0.9375rem] text-ink outline-none focus:border-emphasis';
const BUTTON =
  'flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 font-bold font-head text-[0.9375rem]';
const QUIET =
  'flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-line px-3 text-center font-bold text-[0.8125rem] text-ink';

export function CreateEmailEditor({
  memberId,
  member,
  to,
  phone,
  admin,
  me,
  link,
  onEmail,
  onText,
  onSentInApp,
  onCancel,
}: {
  memberId: string;
  /** The member's name, as on their page. */
  member: string;
  /** Their email address, and the number they sign in with: either may be missing. */
  to: string | null;
  phone: string | null;
  /** The administrator's name, and id. */
  admin: string | null;
  me: string | null;
  /** The member's link, with this administrator's ref. */
  link: string;
  /** Create email pressed: the words as written, to open the mail app with. */
  onEmail: (message: { subject: string; body: string }) => void;
  /** Create SMS text pressed: the same, to open Messages with. */
  onText: (message: { subject: string; body: string }) => void;
  /** Sent as a direct message: the conversation's id. */
  onSentInApp: (threadId: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [saved, setSaved] = useState<SavedMessage[] | null | undefined>(undefined);
  const [base, setBase] = useState<OpenMessage>(CLUB_OPEN);
  const [subject, setSubject] = useState(CLUB_OPEN.subject);
  const [body, setBody] = useState(CLUB_OPEN.body);
  // Typed in before the saved messages came: keep what they wrote.
  const [identity] = useState(() => crypto.randomUUID());
  const touched = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const [opening, setOpening] = useState(false);
  const [asking, setAsking] = useState<Then | null>(null);
  const [saveName, setSaveName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void fetchSavedMessages().then((read) => {
      if (!live) return;
      setSaved(read);
      if (touched.current) return;
      const start = startingMessage(read, me);
      setBase(start);
      setSubject(start.subject);
      setBody(start.body);
    });
    return () => {
      live = false;
    };
  }, [me]);

  // The box grows with the message, so it never ends on half a line.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again whenever the words or the view change
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${String(el.scrollHeight + 4)}px`;
  }, [body, opening, asking]);

  const names = { member, admin, link };
  const starting = startingMessage(saved ?? null, me);
  const replacing = saved?.find(
    (m) => m.name.trim().toLowerCase() === saveName.trim().toLowerCase(),
  );
  const changed = subject.trim() !== base.subject.trim() || body.trim() !== base.body.trim();
  const filledBody = fillMessage(body, names);
  const tooLong = filledBody.length > MESSAGE_MAX;
  const first = firstName(member) || member;

  function open(message: OpenMessage) {
    setBase(message);
    setSubject(message.subject);
    setBody(message.body);
    setOpening(false);
    setError(null);
  }

  /** Create email or Send in the app; with the words changed, ask to save them first. */
  function go(then: Then) {
    setError(null);
    if (!body.trim()) {
      setError('Write a message first.');
      return;
    }
    const unknown = unknownPlaceholder(to ? `${subject}\n${body}` : body);
    if (unknown) {
      setError(
        `${unknown} would go out as typed: use ${FIRST_NAME}, ${MY_NAME} or ${PROFILE_LINK}.`,
      );
      return;
    }
    if (changed && saved !== null && saved !== undefined) {
      setSaveName(base.id ? base.name : '');
      setAsking(then);
      return;
    }
    void finish(then);
  }

  async function finish(then: Then) {
    if (then === 'email') {
      onEmail({ subject, body });
      return;
    }
    if (then === 'text') {
      onText({ subject, body });
      return;
    }
    if (tooLong) {
      setError(
        `A message in the app holds ${MESSAGE_MAX.toLocaleString('en-US')} characters at most. Shorten it.`,
      );
      return;
    }
    // It goes right away and cannot be taken back, unlike a draft in the mail app.
    if (!window.confirm(`Send this to ${first} in the app now?`)) return;
    setBusy(true);
    try {
      const opened = await openDirect(memberId);
      if (!opened.ok) {
        setError(opened.error);
        return;
      }
      const sent = await sendMessage(
        opened.value,
        me ?? '',
        filledBody.trim(),
        [],
        null,
        null,
        undefined,
        identity,
      );
      if (!sent.ok) {
        setError(sent.error);
        return;
      }
      await onSentInApp(opened.value);
    } finally {
      setBusy(false);
    }
  }

  async function saveThen(then: Then) {
    if (!saveName.trim()) {
      setError('Give the message a name.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await saveMessage(saveName, subject, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const read = await fetchSavedMessages();
    setSaved(read);
    const now = read?.find((m) => m.name.toLowerCase() === saveName.trim().toLowerCase());
    if (now) setBase({ id: now.id, name: now.name, subject: now.subject, body: now.body });
    setAsking(null);
    await finish(then);
  }

  async function remove(message: SavedMessage) {
    if (!window.confirm(`Delete “${message.name}” for every administrator?`)) return;
    if (await deleteSavedMessage(message.id)) {
      setSaved(await fetchSavedMessages());
      if (base.id === message.id) setBase({ ...base, id: null });
    } else {
      setError('It was not deleted. Try again.');
    }
  }

  if (opening) {
    return (
      <div className="mt-3">
        <p className="font-bold text-[0.875rem] text-ink">Open a message</p>
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {[null, ...(saved ?? [])].map((message) => (
            <li key={message?.id ?? 'club'} className="flex items-center gap-2 px-3 py-2">
              <button
                type="button"
                onClick={() => {
                  open(
                    message
                      ? {
                          id: message.id,
                          name: message.name,
                          subject: message.subject,
                          body: message.body,
                        }
                      : CLUB_OPEN,
                  );
                }}
                className="min-h-[44px] min-w-0 flex-1 text-left"
              >
                <span className="flex items-center gap-2 font-bold text-[0.875rem] text-ink">
                  <span className="min-w-0 truncate">{message?.name ?? CLUB_OPEN.name}</span>
                  {(message?.id ?? null) === starting.id ? (
                    <span className="flex-none rounded-full bg-tint px-2 py-0.5 font-bold text-[0.6875rem] text-ink2">
                      Opens first for you
                    </span>
                  ) : null}
                </span>
                <span className="block truncate text-[0.78125rem] text-grey">
                  {message
                    ? `Saved by ${message.by?.id === me ? 'you' : (message.by?.name ?? 'an administrator')} ${savedWhen(message.at)}`
                    : 'The club’s standard wording'}
                </span>
              </button>
              {message ? (
                <button
                  type="button"
                  aria-label={`Delete ${message.name}`}
                  onClick={() => {
                    void remove(message);
                  }}
                  className="grid h-11 w-11 flex-none place-items-center rounded-xl text-grey"
                >
                  <Trash2 aria-hidden="true" className="h-[18px] w-[18px]" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {error ? (
          <p role="alert" className="mt-2 text-[0.78125rem] text-destructive">
            {error}
          </p>
        ) : null}
        <div className="mt-2 flex">
          <button
            type="button"
            onClick={() => {
              setOpening(false);
            }}
            className={QUIET}
          >
            Back to the message
          </button>
        </div>
      </div>
    );
  }

  if (asking) {
    return (
      <form
        className="mt-3 rounded-xl bg-tint p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void saveThen(asking);
        }}
      >
        <p className="font-bold text-[0.9375rem] text-ink leading-snug">
          Save this message for next time?
        </p>
        <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
          Create email will start with it for you next time, and every administrator can open it.
        </p>
        <label htmlFor="save-name" className="mt-3 block font-bold text-[0.8125rem] text-ink">
          Name
        </label>
        <input
          id="save-name"
          value={saveName}
          maxLength={80}
          placeholder="Like “Short ask”"
          onChange={(e) => {
            setSaveName(e.target.value);
          }}
          className={FIELD}
        />
        {replacing ? (
          <p className="mt-2 flex gap-1.5 font-bold text-[0.78125rem] text-ink leading-[1.45]">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 flex-none text-gold-dp" />
            <span>
              This replaces the saved message{' '}
              <span className="whitespace-nowrap">“{replacing.name}”</span>
              {replacing.by && replacing.by.id !== me
                ? `, saved by ${replacing.by.name ?? 'another administrator'}`
                : ''}
              .
            </span>
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-[0.78125rem] text-destructive">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className={cn(BUTTON, 'mt-3 bg-action text-white disabled:opacity-60')}
        >
          {busy
            ? 'Saving…'
            : `${replacing ? 'Replace' : 'Save'} and ${asking === 'email' ? 'create email' : asking === 'text' ? 'create SMS text' : 'send'}`}
        </button>
        <div className="mt-2 flex flex-col gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setAsking(null);
              void finish(asking);
            }}
            className={QUIET}
          >
            {asking === 'email'
              ? 'Create email without saving'
              : asking === 'text'
                ? 'Create SMS text without saving'
                : 'Send without saving'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setAsking(null);
              setError(null);
            }}
            className={QUIET}
          >
            Back to editing
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[0.875rem] text-ink">
          <span className="text-grey">Message:</span> <b className="font-bold">{base.name}</b>
          {changed ? <span className="text-grey"> (edited)</span> : null}
        </p>
        {saved ? (
          <button
            type="button"
            onClick={() => {
              setOpening(true);
              setError(null);
            }}
            className="flex min-h-[40px] flex-none items-center gap-1.5 rounded-xl border border-line px-3 font-bold text-[0.8125rem] text-ink"
          >
            <FolderOpen aria-hidden="true" className="h-4 w-4" />
            Open
          </button>
        ) : null}
      </div>
      {to ? (
        <>
          <label htmlFor="ask-subject" className="mt-2 block font-bold text-[0.8125rem] text-ink">
            Subject
          </label>
          <input
            id="ask-subject"
            value={subject}
            maxLength={200}
            onChange={(e) => {
              touched.current = true;
              setSubject(e.target.value);
            }}
            className={FIELD}
          />
        </>
      ) : null}
      <label htmlFor="ask-body" className="mt-3 block font-bold text-[0.8125rem] text-ink">
        Message
      </label>
      <textarea
        id="ask-body"
        ref={box}
        rows={8}
        value={body}
        maxLength={MESSAGE_MAX}
        onChange={(e) => {
          touched.current = true;
          setBody(e.target.value);
        }}
        className={cn(FIELD, 'resize-none overflow-hidden leading-[1.45]')}
      />
      <p className="mt-1.5 text-[0.78125rem] text-grey leading-[1.45]">
        In the {to ? 'subject and message' : 'message'}, {FIRST_NAME} becomes {first}, {MY_NAME}{' '}
        becomes {firstName(admin) || 'your first name'}, and {PROFILE_LINK} is the link to {first}’s
        profile.
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-[0.78125rem] text-destructive">
          {error}
        </p>
      ) : null}
      {to ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              go('email');
            }}
            className={cn(BUTTON, 'mt-3 bg-action text-white disabled:opacity-60')}
          >
            <Mail aria-hidden="true" className="h-[18px] w-[18px]" />
            Create email
          </button>
          <p className="mt-1.5 break-words text-[0.78125rem] text-grey leading-[1.45]">
            Opens your mail app with this email addressed to {to}. Nothing is sent until you press
            Send there.
          </p>
        </>
      ) : null}
      {phone ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              go('text');
            }}
            className={cn(
              BUTTON,
              'mt-3 disabled:opacity-60',
              to ? 'border-[1.6px] border-emphasis text-emphasis' : 'bg-action text-white',
            )}
          >
            <MessageSquare aria-hidden="true" className="h-[18px] w-[18px]" />
            Create SMS text
          </button>
          <p className="mt-1.5 text-[0.78125rem] text-grey leading-[1.45]">
            Opens your Messages app with this text addressed to{' '}
            <span className="whitespace-nowrap">{displayPhone(phone)}</span>
            {to ? ', without the subject' : ''}. Nothing is sent until you press Send there.
          </p>
        </>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          go('app');
        }}
        className={cn(
          BUTTON,
          'mt-3 border-[1.6px] border-emphasis text-emphasis disabled:opacity-60',
        )}
      >
        <MessageCircle aria-hidden="true" className="h-[18px] w-[18px]" />
        {busy ? 'Sending…' : 'Send in the app'}
      </button>
      <p className="mt-1.5 text-[0.78125rem] text-grey leading-[1.45]">
        Sends right away as a chat message from you{to ? ', without the subject' : ''}. {first} gets
        a notification
        {to
          ? ', or an email saying they have a message if their notifications are off.'
          : ' if theirs are on; with no email address, nothing else tells them.'}
      </p>
      <div className="mt-2 flex">
        <button type="button" disabled={busy} onClick={onCancel} className={QUIET}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** A {…} that is none of the three, which would go out as typed. */
export function unknownPlaceholder(text: string): string | null {
  const known = new Set([FIRST_NAME, MY_NAME, PROFILE_LINK]);
  return text.match(/\{[^{}\n]{1,40}\}/g)?.find((p) => !known.has(p)) ?? null;
}

/** "on Dec 3". */
function savedWhen(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? ''
    : `on ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}
