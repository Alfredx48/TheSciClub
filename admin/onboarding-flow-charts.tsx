/**
 * Members › Onboarding's flow charts (the owner, 2026-12-09: "I think we need
 * flow charts on the onboarding page with screenshots. Have different
 * sections… start at the top with the landing page and branch out depending
 * on what the user clicks on going down in the flow chart").
 *
 * One chart per way in. Each box is a screen with its picture; the words
 * above a box are what the person tapped or did to get there. Pictures are
 * the tests app's (admin/changes/shots on tests, served at /on-tests/shots),
 * retaken whenever an onboarding screen changes.
 */

/** One picture: the website, the iPhone app, or both when they look the same. */
export interface Shot {
  file: string;
  label: string;
}

export const both = (file: string): Shot => ({ file, label: 'Website and iPhone app' });
export const web = (file: string): Shot => ({ file, label: 'Website' });
export const app = (file: string): Shot => ({ file, label: 'iPhone app' });
export const one = (file: string): Shot => ({ file, label: 'Picture' });

export const SHOTS = '/on-tests/shots/';

interface FlowNode {
  /** What the person tapped or did to get here. */
  via?: string;
  /** Or the condition that leads here, shown in italics. */
  when?: string;
  /** The screen, as titled. */
  screen: string;
  /** A short line under the title. */
  note?: string;
  shots?: readonly Shot[];
  next?: readonly FlowNode[];
}

interface Chart {
  key: string;
  title: string;
  who: string;
  root: FlowNode;
}

const QUESTIONS_BODY: FlowNode = {
  screen: 'Before you join, then the questions',
  note: 'Name, username, birthday, spinal cord, where you live, phone, photo, then Home. See "After the account is made".',
  shots: [both('onboarding-both-before-you-join.jpg')],
};

const QUESTIONS: FlowNode = { ...QUESTIONS_BODY, via: 'Continue' };

/** The questions, then Confirm your email at the end for an address not confirmed yet. */
const QUESTIONS_THEN_CONFIRM: FlowNode = {
  ...QUESTIONS,
  next: [
    {
      when: 'After the photo',
      screen: 'Confirm your email',
      note: 'Moves on by itself once the emailed link is tapped, then Home.',
      shots: [one('2026-12-08-join-email-link-last-screen.jpg')],
    },
  ],
};

const REQUEST: FlowNode = {
  via: 'Request an invite',
  screen: 'Request an invite',
  note: 'Name, a number or an email, how they heard.',
  shots: [one('2026-12-08-request-invite-either-after.jpg')],
  next: [
    {
      via: 'Send request',
      screen: 'Request sent',
      note: 'Waits under Members › Invites.',
    },
  ],
};

const NOT_ON_LIST: FlowNode = {
  screen: "This email isn't on the list",
  note: 'Nothing is sent. The same for a number.',
  shots: [both('onboarding-both-email-not-on-list.jpg')],
  next: [REQUEST],
};

const WELCOME_BACK: FlowNode = {
  via: 'Log in to your account',
  screen: 'Welcome back',
  note: 'The iPhone app leads with Sign in via browser; the website with the number and email.',
  shots: [web('onboarding-web-welcome-back.jpg'), app('onboarding-app-welcome-back.jpg')],
  next: [
    {
      via: 'Text me a code',
      screen: 'Check your texts',
      shots: [both('onboarding-both-check-your-texts.jpg')],
      next: [{ via: 'Types the code', screen: 'Home, signed in' }],
    },
    {
      via: 'Email me a link (in the app: Other ways, Sign in with email)',
      screen: 'Check your email',
      shots: [both('onboarding-both-check-your-email.jpg')],
      next: [{ via: 'Taps the link', screen: 'Home, signed in' }],
    },
    {
      via: 'Sign in via browser (iPhone app)',
      screen: 'The browser',
      note: 'Signs in on the website, or is already signed in there, then hands the sign-in back to the app.',
    },
    {
      via: 'More ways (website) / Other ways (iPhone app)',
      screen: 'Password, Google, Apple',
      shots: [
        web('onboarding-web-welcome-back-more-ways.jpg'),
        app('onboarding-app-welcome-back-other-ways.jpg'),
      ],
      next: [
        {
          via: 'Sign in with a password',
          screen: 'Welcome back, with a password',
          shots: [both('onboarding-both-welcome-back-password.jpg')],
          next: [
            {
              via: 'Forgot password?',
              screen: 'Forgot your password?',
              shots: [both('onboarding-both-forgot-password.jpg')],
            },
          ],
        },
      ],
    },
    {
      when: 'If no account has the number or email',
      screen: 'No account with this number',
      note: 'Nothing is sent.',
      shots: [one('2026-12-08-check-account-first-number.jpg')],
      next: [REQUEST],
    },
  ],
};

const SIGN_IN_INSTEAD: FlowNode = {
  via: 'I already have an account',
  screen: 'Welcome back',
  note: 'As in the first chart.',
  shots: [web('onboarding-web-welcome-back.jpg'), app('onboarding-app-welcome-back.jpg')],
};

/** Join the club's ways on, for a code that lets them in. */
function joinWays(letIn: boolean): FlowNode[] {
  return [
    {
      via: 'Text me a code',
      screen: 'Check your texts',
      ...(letIn ? {} : { note: 'Only a number on the invite list gets a code.' }),
      shots: [both('onboarding-both-check-your-texts.jpg')],
      next: [
        {
          via: 'Types the code',
          screen: 'How should we tell you about new messages?',
          shots: [both('onboarding-both-how-to-tell-you.jpg')],
          next: [{ ...QUESTIONS, note: 'No phone question: they gave one.' }],
        },
      ],
    },
    letIn
      ? {
          via: 'Continue, with an email',
          screen: 'The account is made, and an email goes out',
          note: 'No screen of its own. The address is not confirmed yet, so this Tap to confirm email goes to it at once.',
          shots: [one('2026-12-08-join-email-link-the-email.jpg')],
          next: [QUESTIONS_THEN_CONFIRM],
        }
      : {
          via: 'Continue, with an email',
          screen: 'On the list?',
          note: 'Checked before anything is sent. No screen of its own.',
          next: [
            {
              when: 'If on the list',
              screen: 'Confirm your email',
              note: 'Tap the emailed link, on any device.',
              shots: [one('2026-12-08-join-email-link-last-screen.jpg')],
              next: [QUESTIONS],
            },
            { ...NOT_ON_LIST, when: 'If not' },
          ],
        },
    {
      via: 'More ways to join',
      screen: 'Google or Apple',
      note: 'The iPhone app puts Apple first and uses its own sheets.',
      shots: [web('onboarding-web-join-more-ways.jpg'), app('onboarding-app-join-more-ways.jpg')],
      next: letIn
        ? [{ ...QUESTIONS_BODY, when: 'Once signed in' }]
        : [
            { ...QUESTIONS_BODY, when: 'If invited' },
            { ...NOT_ON_LIST, when: 'If not invited' },
          ],
    },
    {
      via: 'Already a member? Sign in',
      screen: 'Welcome back',
      note: 'As in the first chart.',
      shots: [web('onboarding-web-welcome-back.jpg'), app('onboarding-app-welcome-back.jpg')],
    },
  ];
}

const CHARTS: readonly Chart[] = [
  {
    key: 'direct',
    title: 'Goes to thesciclub.com directly',
    who: 'Signed out, with no link. A device that has signed in before opens on Welcome back.',
    root: {
      screen: 'The SCI Club',
      note: 'The club is invite only. While anybody may join, these buttons become Join the club and I already have an account.',
      shots: [both('onboarding-both-door.jpg')],
      next: [WELCOME_BACK, REQUEST],
    },
  },
  {
    key: 'email-invite',
    title: 'Taps the invite link in an email',
    who: 'thesciclub.com/join?invite=…, sent from Members › Invites to an address.',
    root: {
      screen: 'The SCI Club',
      note: '"<Name>, you have an invite from <inviter>."',
      shots: [both('onboarding-both-invite-welcome.jpg')],
      next: [
        {
          via: 'Join the club',
          screen: 'The account is made',
          note: 'No screen of its own: at once, with the invited address, already confirmed. No Join screen, nothing emailed.',
          next: [QUESTIONS],
        },
        SIGN_IN_INSTEAD,
      ],
    },
  },
  {
    key: 'text-invite',
    title: 'Taps the invite link in a text',
    who: 'thesciclub.com/join?text=…, texted from Members › Invites to a number.',
    root: {
      screen: 'The SCI Club',
      note: '"<Name>, you have an invite from <inviter>."',
      shots: [both('onboarding-both-text-invite-welcome.jpg')],
      next: [
        {
          via: 'Join the club',
          screen: 'How should we tell you about new messages?',
          note: 'The account is made with the invited number. No Join screen, no code.',
          shots: [both('onboarding-both-how-to-tell-you.jpg')],
          next: [{ ...QUESTIONS, note: 'No phone question: they gave one.' }],
        },
        SIGN_IN_INSTEAD,
      ],
    },
  },
  {
    key: 'qr',
    title: 'Scans a QR code',
    who: "An administrator's or an organization admin's code, for an event or a place. It lets in whoever scans it while it is live, even while the club is invite only, and they join as invited by its maker. A code can expire: an expired one opens like the expired link below.",
    root: {
      screen: 'Join the club',
      note: '"You got an invite from <maker> at <organization>." No first screen: a code opens Join.',
      shots: [both('onboarding-both-qr-join.jpg')],
      next: joinWays(true),
    },
  },
  {
    key: 'timed-link',
    title: 'Taps a time-limited invite link',
    who: 'The same code shared as a link: 72 hours unless its maker picks another time, 24 hours for a question shared from the club as an invite. What counts is when it was opened: someone who opened it in time and finishes later is still let in.',
    root: {
      screen: 'thesciclub.com/join?from=…',
      note: 'No screen of its own: it opens Join the club.',
      next: [
        {
          when: 'If opened in time',
          screen: 'Join the club',
          note: '"You got an invite from <maker>."',
          next: joinWays(true),
          shots: [both('onboarding-both-join.jpg')],
        },
        {
          when: 'If opened after it expired',
          screen: 'Join the club',
          note: '"Joining is by invitation only." As if there were no link.',
          shots: [both('onboarding-both-expired-link-join.jpg')],
          next: joinWays(false),
        },
      ],
    },
  },
];

function Pictures({ shots, screen }: { shots: readonly Shot[]; screen: string }) {
  const pair = shots.length > 1;
  return (
    <span className="mt-1.5 flex justify-center gap-1.5">
      {shots.map((shot) => (
        <a
          key={shot.file}
          href={`${SHOTS}${shot.file}`}
          target="_blank"
          rel="noreferrer"
          className="block"
          title={`${screen}, ${shot.label}: open full size`}
        >
          {pair ? (
            <span className="mb-0.5 block font-bold text-[0.5625rem] text-grey uppercase tracking-[0.08em]">
              {shot.label === 'Website' ? 'Web' : 'iPhone'}
            </span>
          ) : null}
          <img
            src={`${SHOTS}${shot.file}`}
            alt={`${screen}, ${shot.label}`}
            loading="lazy"
            className={`block rounded-[6px] border border-line ${pair ? 'w-[76px]' : 'w-[120px]'}`}
          />
        </a>
      ))}
    </span>
  );
}

function Node({ node }: { node: FlowNode }) {
  return (
    <li>
      {node.when ? (
        <span className="flow-via mb-1 block max-w-[170px] text-center text-[0.6875rem] text-grey italic leading-[1.3]">
          {node.when}
        </span>
      ) : node.via ? (
        <span className="flow-via mb-1 block max-w-[170px] text-center font-bold text-[0.6875rem] text-emphasis leading-[1.3]">
          {node.via}
        </span>
      ) : null}
      <span className="block w-[170px] rounded-[10px] border border-line bg-paper px-2 py-1.5 text-center">
        <span className="block font-bold text-[0.75rem] text-ink leading-[1.3]">{node.screen}</span>
        {node.note ? (
          <span className="mt-0.5 block text-[0.6875rem] text-ink2 leading-[1.35]">
            {node.note}
          </span>
        ) : null}
        {node.shots && node.shots.length > 0 ? (
          <Pictures shots={node.shots} screen={node.screen} />
        ) : null}
      </span>
      {node.next && node.next.length > 0 ? (
        <ul>
          {node.next.map((child, index) => (
            <Node key={`${child.via ?? ''}-${child.screen}-${String(index)}`} node={child} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A chart wider than the page opens scrolled to its middle, where its first screen is. */
function centre(box: HTMLDivElement | null) {
  if (box) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
}

export function FlowCharts() {
  return (
    <>
      {CHARTS.map((chart) => (
        <section key={chart.key} aria-labelledby={`chart-${chart.key}`} className="mt-4">
          <h3 id={`chart-${chart.key}`} className="font-bold font-head text-[0.9375rem] text-ink">
            {chart.title}
          </h3>
          <p className="mt-0.5 mb-1.5 text-[0.75rem] text-grey leading-[1.45]">{chart.who}</p>
          <div
            ref={centre}
            className="overflow-x-auto rounded-[14px] border border-line bg-canvas p-3"
          >
            <ul className="flow-tree">
              <Node node={chart.root} />
            </ul>
          </div>
        </section>
      ))}
    </>
  );
}
