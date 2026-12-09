/**
 * A crash in plain words, for anyone reading Admin › Crashes (the owner, 2026-11-30). The
 * technical message stays underneath for whoever fixes it.
 */

/** What happened, then what it means for the member. First match wins. */
const PLAIN: [RegExp, string][] = [
  [
    // src/lib/files-as-pages.ts
    /A part of the app was kept as the site’s page/,
    'Right after a release, the phone asked for a piece of the app before Cloudflare had it, got the club’s start page instead, and kept that. Every screen that needs that piece stays blank, and reloading or reopening does not fix it; the files are named below.',
  ],
  [
    /React error #185\b|Maximum update depth exceeded/i,
    'A screen got stuck redrawing itself over and over, so the app stopped it. The member probably saw that screen go blank or show an error; opening it again usually works.',
  ],
  [
    /Maximum call stack size exceeded|too much recursion/i,
    'Part of the app kept calling itself without end until the phone stopped it. Whatever the member was doing did not finish.',
  ],
  [
    /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading (CSS )?chunk \S+ failed|error loading dynamically imported/i,
    'The app tried to load a piece of itself that a newer release had already replaced. Closing and reopening the app fixes it.',
  ],
  [
    /QuotaExceededError|quota (has been )?exceeded/i,
    'The space the phone gives the app for saved things was full, so something could not be saved.',
  ],
  [
    /Failed to fetch|Load failed|NetworkError|network request failed|The Internet connection appears to be offline/i,
    'The phone lost its connection while asking the club for something.',
  ],
  [
    /AbortError|aborted/i,
    'A request was cancelled before it finished, usually because the member left the screen.',
  ],
  [
    /^Script error\.?$/i,
    'Something went wrong in code that is not the club’s (a browser add-on or another site), so the browser gives no details. Usually nothing to fix.',
  ],
  [
    /Cannot read propert(y|ies) of (undefined|null)|undefined is not an object|null is not an object|is undefined|is null\b/i,
    'The app expected some information to be there, and it was missing. That screen, or the button the member pressed, did not work.',
  ],
  [
    /is not a function/i,
    'The app tried to use something this phone, browser or version of the app does not have. That screen, or the button the member pressed, did not work.',
  ],
  [
    /Minified React error #\d+/i,
    'A screen hit a mistake in the app’s code while drawing, so it could not show.',
  ],
];

/** One sentence anyone can read; the kind decides the words when the message is not known. */
export function plainCrash(kind: string, message: string): string {
  // What the database said behind a sentence the member saw (app-errors.ts, noteDatabase).
  if (
    kind === 'database' &&
    /^(PGRST20[25]|42883|42P01|42703)\b|does not exist|schema cache/.test(message)
  ) {
    return 'The app asked the database for a table, column or function that is not there: this copy of the app and the database no longer match. The member was shown a pop-up to update the app or open the website (on the website, to reload).';
  }
  if (kind === 'database') {
    return 'The database refused something in a way the app has no sentence for. The member saw “Something went wrong. Try again in a minute.”';
  }
  for (const [pattern, sentence] of PLAIN) {
    if (pattern.test(message)) return sentence;
  }
  if (kind === 'render')
    return 'A screen hit a mistake in the app’s code while drawing, so it could not show.';
  if (kind === 'promise') {
    return 'Something the app started in the background failed and nothing caught it. The member may not have noticed.';
  }
  return 'Something unexpected went wrong in the app’s code. The details below are for whoever fixes it.';
}

/** Screens by their route; the most specific first. */
const SCREENS: [RegExp, string][] = [
  [/^\/chat\/rooms\/[^/]+\/topics\//, 'a topic in a room'],
  [/^\/chat\/rooms\/new/, 'starting a room'],
  [/^\/chat\/rooms\/[^/]+\/new/, 'starting a topic in a room'],
  [/^\/chat\/rooms\//, 'a room'],
  [/^\/chat\/t\/[^/]+\/members/, 'the people in a group chat'],
  [/^\/chat\/t\//, 'a conversation'],
  [/^\/chat\/new-group/, 'starting a group chat'],
  [/^\/chat\/new/, 'starting a conversation'],
  [/^\/chat/, 'Chat'],
  [/^\/events\/new/, 'adding an event'],
  [/^\/events\/invites/, 'event invitations'],
  [/^\/events\/organizations\//, 'an organization'],
  [/^\/events\/[^/]+\/check-in/, 'checking in to an event'],
  [/^\/events\/[^/]+\/(guests|check-ins)/, 'an event’s guest list'],
  [/^\/events\/[^/]+\/(edit|dates)/, 'changing an event'],
  [/^\/events\/[^/]+\/review/, 'how an event went'],
  [/^\/(events|e)\/[^/]+/, 'an event'],
  [/^\/events/, 'Events'],
  [/^\/peers\/[^/]+/, 'a member’s profile'],
  [/^\/peers/, 'Peers'],
  [/^\/home\/new/, 'writing a post on Home'],
  [/^\/home/, 'Home'],
  [/^\/me\/journey/, 'My journey'],
  [/^\/me/, 'Me'],
  [/^\/profile/, 'editing a profile'],
  [/^\/notifications/, 'Notifications'],
  [/^\/wheelie-points/, 'Wheelie points'],
  [/^\/(join|request-invite|app-sign-in|reset-password)/, 'signing in or joining'],
  [/^\/stats/, 'Stats'],
  [/^\/admin/, 'the app’s Admin'],
  [/^\/$/, 'the front page'],
];

export function plainScreen(screen: string): string {
  for (const [pattern, name] of SCREENS) {
    if (pattern.test(screen)) return name;
  }
  return screen;
}

/** "a", "a and b", "a, b and c"; the same name twice once. */
export function andList(items: string[]): string {
  const names = [...new Set(items)];
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
