import { Check } from 'lucide-react';
import { type CAMPS_BEFORE, type Camp, signUpWords } from './camps';
import { dayOf, monthOf, rangeWords } from './dates';
import { LINK, PageLink } from './shell';

/** How to sign up, without whom to call or write: that is on the camp's page. */
const inShort = (apply: string) => {
  const words = signUpWords(apply);
  return (words.charAt(0).toLowerCase() + words.slice(1)).replace(/:.*$/, '');
};

/** The camps still to come, each of which opens its page, then those with no new dates yet. */
export function CampLists({
  coming,
  before,
}: {
  coming: readonly Camp[];
  before: typeof CAMPS_BEFORE;
}) {
  return (
    <>
      {coming.length > 0 && (
        <ul className="mt-5 grid gap-3 md:grid-cols-2">
          {coming.map(({ id, name, where, from, to, about, only, apply, full }) => (
            <li
              key={id}
              className="relative flex gap-4 rounded-2xl border border-line bg-paper p-4 hover:border-grey sm:p-5"
            >
              <div
                aria-hidden="true"
                className="grid h-16 w-16 shrink-0 content-center rounded-xl bg-navy text-center text-white"
              >
                <span className="font-bold text-[0.9375rem] leading-tight">{monthOf(from)}</span>
                <span className="font-bold font-display text-[1.625rem] leading-none">
                  {dayOf(from)}
                </span>
              </div>
              <div>
                <h3 className="font-bold text-[1.1875rem] leading-snug">
                  <PageLink page={`camp=${id}`} className={`${LINK} after:absolute after:inset-0`}>
                    {name}
                  </PageLink>
                </h3>
                <p className="mt-1">
                  {rangeWords(from, to)}
                  <br />
                  {where}
                </p>
                {only && <p className="mt-1.5 font-bold">{only}</p>}
                <p className="mt-1.5 text-ink2">{about}</p>
                <p
                  className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${
                    full ? 'bg-canvas text-ink2' : 'bg-tint font-bold text-emphasis'
                  }`}
                >
                  {/^open(?!s)/i.test(apply) && (
                    <Check aria-hidden="true" className="h-4.5 w-4.5" />
                  )}
                  Sign up: {inShort(apply)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {before.length > 0 && (
        <>
          <h3 className="mt-7 font-bold text-[1.1875rem]">Held in 2026, no 2027 dates yet</h3>
          <ul className="mt-2 grid gap-x-8 md:grid-cols-2">
            {before.map(({ name, where, when, link }) => (
              <li key={name} className="border-line border-b py-3">
                <a href={link} className={LINK}>
                  {name}
                </a>
                <span className="block text-ink2">
                  {where}. Was in {when}.
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
