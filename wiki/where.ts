import { useEffect, useState } from 'react';
import { inEnglish, plain } from './languages/words';
import type { Spot } from './near';
import type { Kind } from './organization';
import { isArea, matching } from './organizations';
import { sportIn } from './sport-words';
import { type Town, townCalled } from './towns/towns';

/** What was typed, once it is known whether it names a town. */
export interface Where {
  words: string;
  town: Town | null;
  /** What they ask for there: "tennis", of "tennis Denver". */
  asking: string;
}

/** The typing has to rest this long. */
const REST = 350;

/** Whether this is in the name of somebody on the map, and no town where somebody is. */
function isTaken(kind: Kind, words: string): boolean {
  const asked = plain(words);
  const found = matching(kind, words);
  return (
    found.some(({ organization }) => ` ${plain(organization.name)}`.includes(` ${asked}`)) &&
    !found.some(({ city = '' }) => plain(city) === asked)
  );
}

async function find(kind: Kind, typed: string, near: Spot | null): Promise<Where> {
  const words = inEnglish(typed);
  const meant = sportIn(words);
  const none = { words: typed, town: null, asking: typed };
  // A state or a country is not a town, though there is a Kansas in Oklahoma.
  if (isArea(words) || (meant && (meant.rest === '' || isArea(meant.rest)))) return none;
  // The whole of it first: Bowling Green is no place to go bowling.
  const town = await townCalled(words, near, isTaken(kind, words));
  if (town) return { words: typed, town, asking: '' };
  const there = meant && (await townCalled(meant.rest, near, false));
  return there ? { words: typed, town: there, asking: meant.called } : none;
}

/**
 * The town that was typed into the search, and what to look for there. While somebody types on, the
 * last one stays, so that the map does not jump at every letter.
 */
export function useWhere(
  words: string,
  kind: Kind,
  near: Spot | null | undefined,
  before: Where | undefined,
): Where {
  const [where, setWhere] = useState(before);
  const settled = where?.words === words;
  useEffect(() => {
    if (settled || words.trim() === '') return;
    let gone = false;
    const timer = setTimeout(() => {
      find(kind, words, near ?? null)
        .catch(() => ({ words, town: null, asking: words }))
        .then(
          (next) => {
            if (!gone) setWhere(next);
          },
          () => undefined,
        );
    }, REST);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [settled, words, kind, near]);
  return where && (settled || (where.town && words.trim() !== ''))
    ? where
    : { words, town: null, asking: words };
}
