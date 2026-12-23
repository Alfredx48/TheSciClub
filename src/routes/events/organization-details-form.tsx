import { useState } from 'react';
import { useAnnounce } from '@/lib/announce';
import {
  type OrganizationDetails,
  saveOrganizationDetails,
  useOrganizationExtras,
} from '@/lib/organization-extras';

const LABEL = 'mt-4 block font-bold text-[0.875rem] text-ink';
const FIELD =
  'mt-1.5 min-h-[46px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 font-normal text-[1rem] text-ink outline-none focus:border-emphasis';
const NETWORKS = ['Facebook', 'Instagram', 'YouTube', 'TikTok', 'LinkedIn', 'X'];

/** "borp.org" as it is typed, as the link it means. */
export const asLink = (typed: string): string => {
  const words = typed.trim();
  return !words || /^https?:\/\//i.test(words) ? words : `https://${words}`;
};

/**
 * Contact, social pages, cost and season, under the organization's own form
 * on its Edit page, for the same people (20261223100000).
 */
export function OrganizationDetailsForm({ organizationId }: { organizationId: string }) {
  const { details, known } = useOrganizationExtras(organizationId);
  // Never offered on a failed read: saving it would empty what is there.
  if (!known) return null;
  return <Form organizationId={organizationId} details={details} />;
}

function Form({
  organizationId,
  details,
}: {
  organizationId: string;
  details: OrganizationDetails | null;
}) {
  const announce = useAnnounce();
  const [draft, setDraft] = useState({
    phone: details?.phone ?? '',
    email: details?.email ?? '',
    website: details?.website ?? '',
    cost: details?.cost ?? '',
    season: details?.season ?? '',
    hours: details?.hours ?? '',
    offers: (details?.offers ?? []).join('\n'),
  });
  const [social, setSocial] = useState<Record<string, string>>(
    Object.fromEntries((details?.social ?? []).map(({ name, link }) => [name, link])),
  );
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [failure, setFailure] = useState<string | null>(null);
  // Theirs that is not on the list keeps its place.
  const networks = [...new Set([...NETWORKS, ...Object.keys(social)])];

  const text = (
    key: keyof typeof draft,
    label: string,
    more: { type?: string; max: number; placeholder?: string; rows?: number },
  ) => {
    const shared = {
      id: `organization-${key}`,
      value: draft[key],
      maxLength: more.max,
      placeholder: more.placeholder,
      className: FIELD,
      onChange: (e: { target: { value: string } }) => {
        setDraft({ ...draft, [key]: e.target.value });
        setState('idle');
      },
    };
    return (
      <>
        <label htmlFor={shared.id} className={LABEL}>
          {label}
        </label>
        {more.rows ? (
          <textarea rows={more.rows} {...shared} />
        ) : (
          <input type={more.type ?? 'text'} {...shared} />
        )}
      </>
    );
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setState('saving');
        setFailure(null);
        void saveOrganizationDetails(organizationId, {
          ...draft,
          website: asLink(draft.website),
          offers: draft.offers
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean),
          social: networks.flatMap((name) => {
            const link = asLink(social[name] ?? '');
            return link ? [{ name, link }] : [];
          }),
        }).then((done) => {
          setState(done.ok ? 'saved' : 'idle');
          if (done.ok) announce('The contact details are saved.');
          else setFailure(done.error);
        });
      }}
      className="mt-4 rounded-[14px] border border-line bg-paper p-4"
    >
      <h2 className="font-bold font-head text-[1rem] text-ink">Contact and details</h2>
      <p className="mt-1 text-[0.875rem] text-ink2">
        Use the organization’s own phone and email, not a person’s. Leave empty what you don’t know.
      </p>
      {text('phone', 'Phone', { type: 'tel', max: 60 })}
      {text('email', 'Email', { type: 'email', max: 200 })}
      {text('website', 'Website', { type: 'url', max: 480, placeholder: 'https://' })}
      <fieldset>
        <legend className="block pt-5 font-bold text-[0.875rem] text-ink">Social pages</legend>
        {networks.map((name) => (
          <label key={name} className="mt-2.5 block text-[0.875rem] text-ink">
            {name}
            <input
              type="url"
              value={social[name] ?? ''}
              maxLength={480}
              placeholder="https://"
              onChange={(e) => {
                setSocial({ ...social, [name]: e.target.value });
                setState('idle');
              }}
              className={FIELD}
            />
          </label>
        ))}
      </fieldset>
      {text('offers', 'What they offer, one on each line', {
        max: 2000,
        rows: 4,
        placeholder: 'Lessons\nEquipment to borrow or rent',
      })}
      {text('cost', 'Cost', { max: 300, placeholder: 'For example, free for members' })}
      {text('season', 'Time of year', { max: 300, placeholder: 'For example, May to October' })}
      {text('hours', 'Hours', {
        max: 600,
        rows: 3,
        placeholder: 'For example, Saturdays 10 AM to 2 PM',
      })}
      <button
        type="submit"
        disabled={state === 'saving'}
        className="mt-5 min-h-12 w-full rounded-[13px] bg-action font-bold font-head text-[0.9375rem] text-white disabled:opacity-50"
      >
        {state === 'saving' ? 'Saving…' : 'Save contact and details'}
      </button>
      {state === 'saved' ? <p className="mt-2 text-[0.875rem] text-ink2">Saved.</p> : null}
      {failure ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
          {failure}
        </p>
      ) : null}
    </form>
  );
}
