import { allOn, type EmailKind, useEmailSettings } from '@/lib/email-settings';
import { cn } from '@/lib/utils';

/**
 * Email, on Me › Settings, under Notifications (the owner, 2026-12-02): a
 * switch for each email the club sends that can be switched off, and All
 * emails above them. Every one of those emails ends with Unsubscribe, which
 * opens here (/me?tab=settings).
 *
 * About the account, not this device, unlike Notifications above it. Codes
 * and sign-in links are not here: they come only when asked for.
 */

const KINDS: { kind: EmailKind; label: string; hint: string }[] = [
  {
    kind: 'messages',
    label: 'Messages and mentions',
    hint: 'While notifications are off on all your devices: within 10 minutes, 8 am to 9 pm your time. At most two a day, except Important messages; the rest arrive in your morning roundup.',
  },
  {
    kind: 'roundup',
    label: 'Morning roundup',
    hint: 'At 8 am your time, only when something is waiting: replies and anything you haven’t opened. You’re emailed about each thing only once.',
  },
  {
    kind: 'reminders',
    label: 'Event reminders and changes',
    hint: 'The day before an event you’re going to. If your notifications are off, also when its time or place changes.',
  },
  {
    kind: 'waiting',
    label: 'Requests waiting on you',
    hint: 'When a request, such as someone asking to join, has waited a day for your answer.',
  },
  {
    kind: 'digest',
    label: 'The Monday email',
    hint: 'For administrators: last week’s numbers and anything that needs a look.',
  },
];

function Switch({
  label,
  hint,
  on,
  onPress,
  strong = false,
}: {
  label: string;
  hint?: string | undefined;
  /** 'mixed': All of these while some are on and some off. */
  on: boolean | 'mixed';
  onPress: () => void;
  strong?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPress}
      className="flex min-h-[44px] w-full items-center gap-3 py-1.5 text-left"
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn('block text-[0.875rem] text-ink leading-[1.4]', strong && 'font-semibold')}
        >
          {label}
        </span>
        {hint ? (
          <span className="block text-[0.78125rem] text-ink2 leading-[1.4]">{hint}</span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'flex-none rounded-full px-[0.8em] py-[0.3em] font-bold font-head text-[0.75rem]',
          on === true ? 'bg-action text-white' : 'border border-line text-ink2',
        )}
      >
        {on === 'mixed' ? 'Some' : on ? 'On' : 'Off'}
      </span>
    </button>
  );
}

export function EmailSettings({ userId, isAdmin }: { userId: string; isAdmin: boolean }) {
  const { settings, error, set } = useEmailSettings(userId, isAdmin);
  if (!settings) return null;
  const shown = KINDS.filter((k) => settings[k.kind] !== undefined);
  const all = allOn(settings);
  const none = shown.every((k) => settings[k.kind] === false);

  return (
    <section aria-labelledby="email-settings-heading" className="mt-6">
      <h2
        id="email-settings-heading"
        className="mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]"
      >
        Email
      </h2>
      <div className="rounded-[17px] border border-line bg-paper px-3.5 py-2">
        <Switch
          label="All of these"
          hint={all || none ? undefined : 'Some are off. Tap to turn them all on.'}
          on={all ? true : none ? false : 'mixed'}
          strong
          onPress={() => {
            void set(
              shown.map((k) => k.kind),
              !all,
            );
          }}
        />
        <div className="mt-1 border-line border-t pt-1">
          {shown.map((k) => (
            <Switch
              key={k.kind}
              label={k.label}
              hint={k.hint}
              on={settings[k.kind] === true}
              onPress={() => {
                void set([k.kind], !settings[k.kind]);
              }}
            />
          ))}
        </div>
        <p className="mt-1.5 mb-1 text-[0.78125rem] text-grey leading-[1.45]">
          You’ll still get event invitations from other members, and sign-in links and codes you ask
          for.
        </p>
        {error ? (
          <p role="alert" className="mb-1.5 text-[0.8125rem] text-destructive leading-[1.45]">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
