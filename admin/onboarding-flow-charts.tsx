import { Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { type ScreenShot, ScreensViewer } from './shot-viewer';

/**
 * Members › Onboarding's flow charts (the owner, 2026-12-09: "I think we need
 * flow charts on the onboarding page with screenshots. Have different
 * sections… start at the top with the landing page and branch out depending
 * on what the user clicks on going down in the flow chart").
 *
 * One chart per way in. Each box is a screen, in words; the words above a box
 * are what the person tapped or did to get there. The pictures are not in the
 * chart (the owner, the same day, of a chart with one in every box: "It is hard
 * to navigate the screenshots. Can we stick with simpler to follow flowchart
 * and when you click on a box it shows the relevant screenshots?"): a box that
 * has them is a button, and a press opens them large, the website beside the
 * iPhone app where the two differ (ScreensViewer). Pictures are the tests
 * app's (admin/changes/shots on tests, served at /on-tests/shots), retaken
 * whenever an onboarding screen changes.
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
    // The first screen first, as an invite's link (the owner, 2026-12-10: "we need to start on
    // the main page as it introduces the app to people"); a code opened Join until then.
    root: {
      screen: 'The SCI Club',
      note: '"You have an invite from <maker> at <organization>."',
      shots: [both('onboarding-both-qr-welcome.jpg')],
      next: [
        {
          via: 'Join the club',
          screen: 'Join the club',
          note: '"You got an invite from <maker> at <organization>."',
          shots: [both('onboarding-both-qr-join.jpg')],
          next: joinWays(true),
        },
        SIGN_IN_INSTEAD,
      ],
    },
  },
  {
    key: 'timed-link',
    title: 'Taps a time-limited invite link',
    who: 'The same code shared as a link: 72 hours unless its maker picks another time, 24 hours for a question shared from the club as an invite. What counts is when it was opened: someone who opened it in time and finishes later is still let in.',
    root: {
      screen: 'thesciclub.com/join?from=…',
      note: 'No screen of its own: it opens the first screen.',
      next: [
        {
          // Its branches are the QR code's, and drawn there only: twice made this chart twice
          // as wide as any other.
          when: 'If opened in time',
          screen: 'The SCI Club',
          note: '"You have an invite from <maker>." From here, the same as Scans a QR code, above.',
          shots: [both('onboarding-both-qr-welcome.jpg')],
        },
        {
          when: 'If opened after it expired',
          screen: 'The SCI Club',
          note: 'Names no invite: "No invite yet? Request an invite" under the buttons.',
          shots: [both('onboarding-both-expired-link-welcome.jpg')],
          next: [
            {
              via: 'Join the club',
              screen: 'Join the club',
              note: '"Joining is by invitation only." As if there were no link.',
              shots: [both('onboarding-both-expired-link-join.jpg')],
              next: joinWays(false),
            },
            SIGN_IN_INSTEAD,
          ],
        },
      ],
    },
  },
];

/** What a box with pictures says under its words: that a press shows them, and whether two. */
function seeLabel(shots: readonly Shot[]): string {
  return shots.length > 1 ? 'See both screens' : 'See the screen';
}

const BOX = 'block w-[136px] rounded-[10px] border px-2 py-1.5 text-center';

function Words({ node }: { node: FlowNode }) {
  return (
    <>
      <span className="block font-bold text-[0.75rem] text-ink leading-[1.3]">{node.screen}</span>
      {node.note ? (
        <span className="mt-0.5 block text-[0.6875rem] text-ink2 leading-[1.35]">{node.note}</span>
      ) : null}
    </>
  );
}

function Node({ node, onOpen }: { node: FlowNode; onOpen: (node: FlowNode) => void }) {
  const shots = node.shots ?? [];
  return (
    <li>
      {node.when ? (
        <span className="flow-via mb-1 block max-w-[136px] text-center text-[0.6875rem] text-grey italic leading-[1.3]">
          {node.when}
        </span>
      ) : node.via ? (
        <span className="flow-via mb-1 block max-w-[136px] text-center font-bold text-[0.6875rem] text-emphasis leading-[1.3]">
          {node.via}
        </span>
      ) : null}
      {shots.length > 0 ? (
        // A screen with pictures is a button: its words stay short, and a press shows the screen.
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            onOpen(node);
          }}
          className={`${BOX} cursor-pointer border-emphasis bg-paper transition-colors hover:bg-emphasis/10`}
        >
          <Words node={node} />
          {/* Underlined, as a link is: the outline alone did not say the box can be pressed. */}
          <span className="mt-1 flex items-center justify-center gap-1 font-bold text-[0.6875rem] text-emphasis">
            <ImageIcon className="h-3 w-3 flex-none" aria-hidden="true" />
            <span className="underline underline-offset-2">{seeLabel(shots)}</span>
          </span>
        </button>
      ) : (
        // No picture: a step with no screen of its own, or one not photographed.
        <span className={`${BOX} border-grey border-dashed bg-transparent`}>
          <Words node={node} />
        </span>
      )}
      {node.next && node.next.length > 0 ? (
        <ul>
          {node.next.map((child, index) => (
            <Node
              key={`${child.via ?? ''}-${child.screen}-${String(index)}`}
              node={child}
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A screen's pictures as the viewer takes them. */
export function viewerShots(screen: string, shots: readonly Shot[]): ScreenShot[] {
  return shots.map((shot) => ({
    url: `${SHOTS}${shot.file}`,
    label: `${screen}, ${shot.label}`,
    // Named only where there are two to tell apart.
    caption: shots.length > 1 ? shot.label : '',
  }));
}

/** A chart wider than the page opens scrolled to its middle, where its first screen is. */
function centre(box: HTMLDivElement | null) {
  if (box) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
}

export function FlowCharts() {
  // The box whose pictures are open, and the chart it is in.
  const [open, setOpen] = useState<{ node: FlowNode; chart: string } | null>(null);
  const shots = open?.node.shots ?? [];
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
              <Node
                node={chart.root}
                onOpen={(node) => {
                  setOpen({ node, chart: chart.title });
                }}
              />
            </ul>
          </div>
        </section>
      ))}
      {open && shots.length > 0 ? (
        <ScreensViewer
          title={open.chart}
          between="the website and the iPhone app"
          open={{ screen: 0, shot: 0 }}
          screens={[{ name: open.node.screen, shots: viewerShots(open.node.screen, shots) }]}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
    </>
  );
}
