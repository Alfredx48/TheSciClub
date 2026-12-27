import { type ReactNode, use, useId, useState } from 'react';
import { US_STATES } from '@/types/domain';
import {
  type About,
  ANYBODY,
  CANADA,
  CONDITIONS,
  ELSEWHERE,
  isNeed,
  NEEDS,
  type NeedId,
  PEOPLE,
} from './grants';
import { OpenContext } from './shell';

/** Kept while the wiki is open, so that Back from a grant's page finds the list as it was. */
let chosen: About = ANYBODY;

export function useAbout(): [About, (about: About) => void] {
  const [about, setAbout] = useState(chosen);
  return [
    about,
    (next) => {
      chosen = next;
      setAbout(next);
    },
  ];
}

interface ChoiceProps {
  label: string;
  value: string;
  any: string;
  onPick: (value: string) => void;
  children: ReactNode;
}

function Choice({ label, value, any, onPick, children }: ChoiceProps) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block font-bold">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onPick(event.target.value);
        }}
        className={`h-12 w-full rounded-xl border px-3 text-[1.0625rem] ${
          value ? 'border-navy bg-navy font-bold text-white' : 'border-grey bg-paper text-ink'
        }`}
      >
        <option value="">{any}</option>
        {children}
      </select>
    </div>
  );
}

const options = (list: readonly { id: string; name: string }[]) =>
  list.map(({ id, name }) => (
    <option key={id} value={id}>
      {name}
    </option>
  ));

interface Props {
  need: NeedId | null;
  about: About;
  onAbout: (about: About) => void;
  found: number;
}

/** What for, and who is asking: over everything else on the page. */
export function GrantFilters({ need, about, onAbout, found }: Props) {
  const open = use(OpenContext);
  const { condition, state, person } = about;
  const on = need !== null || condition !== null || state !== null || person !== null;
  return (
    <section
      id="filters"
      aria-label="Filters"
      className="mt-6 scroll-mt-4 rounded-2xl border border-line bg-paper p-4 sm:p-5"
    >
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Choice
          label="What for"
          any="Anything"
          value={need ?? ''}
          onPick={(value) => {
            open(`grants=${isNeed(value) ? value : ''}`, '#filters');
          }}
        >
          {options(NEEDS)}
        </Choice>
        <Choice
          label="Your disability"
          any="Any disability"
          value={condition ?? ''}
          onPick={(value) => {
            onAbout({ ...about, condition: CONDITIONS.find(({ id }) => id === value)?.id ?? null });
          }}
        >
          {options(CONDITIONS)}
        </Choice>
        <Choice
          label="Where you live"
          any="Anywhere"
          value={state ?? ''}
          onPick={(value) => {
            onAbout({ ...about, state: value || null });
          }}
        >
          {options([
            ...US_STATES.map(([id, name]) => ({ id, name })),
            { id: CANADA, name: 'Canada' },
            { id: ELSEWHERE, name: 'Another country' },
          ])}
        </Choice>
        <Choice
          label="You are"
          any="Anybody"
          value={person ?? ''}
          onPick={(value) => {
            onAbout({ ...about, person: PEOPLE.find(({ id }) => id === value)?.id ?? null });
          }}
        >
          {options(PEOPLE)}
        </Choice>
      </div>
      <p className="mt-3 flex min-h-11 flex-wrap items-center gap-x-5">
        <span aria-live="polite" className="font-bold">
          {found === 1 ? '1 grant found' : `${found} grants found`}
        </span>
        {on && (
          <button
            type="button"
            onClick={() => {
              onAbout(ANYBODY);
              if (need) open('grants=', '#filters');
            }}
            className="min-h-11 font-bold text-emphasis underline underline-offset-4"
          >
            Clear filters
          </button>
        )}
      </p>
    </section>
  );
}
