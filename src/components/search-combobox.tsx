import { ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { matchesSearch } from '@/lib/search';

/**
 * Choosing from a long list (the owner, 2026-11-25 and 2026-11-28): one box
 * that drops down the whole list and narrows it as you type. Organizations,
 * states, injury levels, events, groups, conditions.
 *
 * An ARIA 1.2 combobox, as AddressField's: arrows move, Enter picks, Escape
 * closes. An exact match of a choice's words comes first: "CA" is California.
 *
 * On a touch screen a tap opens the list with the keyboard put away, the box
 * focused but read-only, and a second tap on the box types to search (the
 * owner, 2026-12-05: on an iPhone, choosing an organization straight after
 * typing an email kept the keyboard up and the page jumped about). The arrow
 * does the same, and a choice made by touch puts the keyboard away. Not in
 * free text, where typing is the point.
 *
 * `freeText`: the box's words are the value, and the list only suggests
 * (the condition onboarding asks for, "in your own words").
 */
export interface SearchChoice {
  value: string;
  name: string;
  /** Beside the name, quieter: a town, a code, a date. */
  hint?: string | null;
  /** What else finds it. The name and hint always do. */
  words?: readonly (string | null | undefined)[];
}

export interface SearchSection {
  label: string | null;
  choices: SearchChoice[];
}

function texts(choice: SearchChoice): (string | null | undefined)[] {
  return [choice.name, choice.hint, ...(choice.words ?? [])];
}

function exactly(choice: SearchChoice, find: string): boolean {
  const lower = find.toLowerCase();
  return texts(choice).some((text) => text?.trim().toLowerCase() === lower);
}

export function SearchCombobox({
  id,
  label,
  labelClassName = 'block font-bold text-[0.8125rem] text-ink',
  sections,
  value,
  onChange,
  none,
  noneValue = '',
  placeholder = 'Choose or type to search',
  noun = 'choices',
  nothingFound = 'Nothing matches that.',
  freeText = false,
  maxLength,
  disabled = false,
  labelledElsewhere = false,
  describedBy,
  className,
}: {
  id: string;
  /** Its name; drawn above it unless `labelledElsewhere`. */
  label: string;
  labelClassName?: string | undefined;
  sections: SearchSection[];
  value: string;
  onChange: (value: string) => void;
  /** The empty choice, listed first while nothing is typed. */
  none?: string | undefined;
  noneValue?: string;
  placeholder?: string;
  /** For the arrow's name: "Show all {noun}". */
  noun?: string;
  nothingFound?: string;
  freeText?: boolean;
  maxLength?: number;
  disabled?: boolean;
  /** A label of the page's own already names the box (htmlFor its id). */
  labelledElsewhere?: boolean;
  describedBy?: string | undefined;
  className: string;
}) {
  const listId = useId();
  const listBox = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  /** Opened by a touch: the list without the keyboard, until a second tap. */
  const [browsing, setBrowsing] = useState(false);
  const touched = useRef(false);
  /** Focus leaving for a moment, on a second tap: the list stays. */
  const refocusing = useRef(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);

  const all = useMemo(() => sections.flatMap((section) => section.choices), [sections]);
  const chosen = all.find((choice) => choice.value === value);
  const shown = freeText
    ? value
    : (chosen?.name ?? (none !== undefined && value === noneValue ? none : ''));

  const find = (freeText ? value : (query ?? '')).trim();
  // In free text the box always holds the words, so the list narrows only
  // once they have been typed here, not when it opens on a saved answer.
  const narrowing = freeText ? query !== null && find !== '' : find !== '';
  const shownSections = useMemo(() => {
    const out: SearchSection[] = [];
    if (none !== undefined && !narrowing)
      out.push({ label: null, choices: [{ value: noneValue, name: none }] });
    for (const section of sections) {
      const kept = narrowing
        ? section.choices
            .filter((choice) => matchesSearch(texts(choice), find))
            .sort((a, b) => Number(exactly(b, find)) - Number(exactly(a, find)))
        : section.choices;
      if (kept.length > 0) out.push({ label: section.label, choices: kept });
    }
    // Headings only where there is more than one group to tell apart.
    const labelled = out.filter((section) => section.label !== null).length > 1;
    return labelled ? out : out.map((section) => ({ ...section, label: null }));
  }, [find, narrowing, none, noneValue, sections]);
  const flat = shownSections.flatMap((section) => section.choices);
  const expanded = open && !disabled;

  // The chosen one is where the list opens, and the arrows keep the active
  // one in view: it is the option marked selected, so a change of it reruns.
  // biome-ignore lint/correctness/useExhaustiveDependencies: active moves the mark this finds.
  useEffect(() => {
    if (!expanded || !listBox.current) return;
    const at = listBox.current.querySelector<HTMLElement>('[aria-selected="true"]');
    if (at && 'scrollIntoView' in at) at.scrollIntoView({ block: 'nearest' });
  }, [expanded, active]);

  const openList = () => {
    setOpen(true);
    setActive(
      Math.max(
        0,
        flat.findIndex((c) => c.value === value),
      ),
    );
  };
  const close = () => {
    setOpen(false);
    setBrowsing(false);
    setQuery(null);
    setActive(-1);
  };
  const pick = (choice: SearchChoice, byTouch = false) => {
    onChange(choice.value);
    // Chosen by touch: the box lets go, so the keyboard goes away and the
    // next tap opens the list again (iOS drops the click of a tap on a
    // focused box made read-only).
    if (byTouch && !freeText) box.current?.blur();
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = flat.length - 1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!expanded) {
        openList();
        return;
      }
      if (last < 0) return;
      const down = event.key === 'ArrowDown';
      setActive((at) => (down ? (at >= last ? 0 : at + 1) : at <= 0 ? last : at - 1));
    } else if (event.key === 'Enter') {
      const choice = expanded ? flat[active] : undefined;
      if (choice) {
        event.preventDefault();
        pick(choice);
      }
    } else if (event.key === 'Escape' && expanded) {
      // Not the sheet or page around it.
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  let index = -1;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus leaving the box and its list closes the list.
    <div
      onPointerDownCapture={(event) => {
        touched.current = event.pointerType !== 'mouse';
        if (freeText) return;
        if (!touched.current) {
          setBrowsing(false);
          return;
        }
        // A tap on the box or its label, before it focuses the box, so the
        // keyboard does not open; a tap on the open list's box is to type.
        const input = box.current;
        const target = event.target as Element;
        if (!input || (target !== input && !target.closest('label'))) return;
        if (!expanded) setBrowsing(true);
        else if (browsing && target === input) {
          // Focused while read-only, iOS keeps the keyboard down: the box
          // lets go now, editable, and the tap focuses it afresh.
          refocusing.current = true;
          flushSync(() => {
            setBrowsing(false);
          });
          input.blur();
          refocusing.current = false;
        }
      }}
      onBlur={(event) => {
        if (!refocusing.current && !event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      {labelledElsewhere ? null : (
        <label htmlFor={id} className={labelClassName}>
          {label}
        </label>
      )}
      <div className="relative">
        <input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-describedby={describedBy}
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          // Searching names, not writing: no corrections or capitals.
          autoCorrect={freeText ? undefined : 'off'}
          autoCapitalize={freeText ? undefined : 'none'}
          spellCheck={freeText ? undefined : false}
          ref={box}
          readOnly={browsing}
          disabled={disabled}
          maxLength={maxLength}
          placeholder={freeText ? placeholder : shown || placeholder}
          value={freeText ? value : (query ?? shown)}
          onFocus={(event) => {
            if (!freeText) event.currentTarget.select();
          }}
          onClick={() => {
            if (!expanded) openList();
          }}
          onChange={(event) => {
            if (freeText) onChange(event.target.value);
            setQuery(event.target.value);
            setOpen(true);
            setActive(freeText ? -1 : 0);
          }}
          onKeyDown={onKeyDown}
          className={`${className} pr-10`}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={expanded ? `Close the list of ${noun}` : `Show all ${noun}`}
          onMouseDown={(event) => {
            // Keeps focus where it is, so a phone's keyboard does not open.
            event.preventDefault();
          }}
          onClick={() => {
            if (expanded) {
              close();
              return;
            }
            if (touched.current && !freeText) {
              // Into the box, read-only: the keyboard of the field before goes away.
              flushSync(() => {
                setBrowsing(true);
              });
              box.current?.focus({ preventScroll: true });
            }
            openList();
          }}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-grey"
        >
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
      </div>
      {expanded && !(freeText && flat.length === 0) ? (
        <div
          ref={listBox}
          id={listId}
          role="listbox"
          aria-label={label}
          className="mt-1 max-h-[18rem] overflow-y-auto overscroll-contain rounded-[11px] border border-line bg-paper py-1 shadow-sm"
        >
          {flat.length === 0 ? (
            <p role="status" className="px-3 py-2 text-[0.8125rem] text-grey">
              {nothingFound}
            </p>
          ) : (
            shownSections.map((section) => (
              // biome-ignore lint/a11y/useSemanticElements: a group of options inside a listbox, which fieldset is not.
              <div
                key={section.label ?? section.choices[0]?.value}
                role="group"
                aria-label={section.label ?? undefined}
              >
                {section.label ? (
                  <p
                    aria-hidden="true"
                    className="px-3 pt-2 pb-1 font-bold text-[0.6875rem] text-grey uppercase tracking-[0.1em]"
                  >
                    {section.label}
                  </p>
                ) : null}
                {section.choices.map((choice) => {
                  index += 1;
                  const at = index;
                  return (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: the box's own keys choose it (aria-activedescendant).
                    <div
                      key={choice.value}
                      id={`${listId}-${at}`}
                      role="option"
                      aria-selected={at === active}
                      tabIndex={-1}
                      className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-left text-[0.875rem] text-ink ${
                        at === active ? 'bg-tint outline-2 outline-emphasis -outline-offset-2' : ''
                      } ${choice.value === value ? 'font-bold' : ''}`}
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      onMouseEnter={() => {
                        setActive(at);
                      }}
                      onClick={() => {
                        pick(choice, touched.current);
                      }}
                    >
                      <span>{choice.name}</span>
                      {choice.hint ? (
                        <span className="shrink-0 font-normal text-[0.75rem] text-grey">
                          {choice.hint}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
