import { Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { app, both, FlowCharts, one, type Shot, viewerShots, web } from './onboarding-flow-charts';
import { ScreensViewer } from './shot-viewer';

/**
 * Members › Onboarding: every way into the club, screen by screen (the owner,
 * 2026-12-08: "Let's put a page on admin for the full onboarding flow for the
 * different paths"). Written by hand from the app's code, so it says what a
 * person sees: each screen's title, its buttons, what it sends and where it
 * leads. A step marked "On tests" is not on the live app yet.
 */

interface Step {
  /** The screen's title, as the person sees it. */
  screen: string;
  /** What it says or asks, in short. */
  says?: string;
  /** Its buttons, word for word. */
  buttons?: readonly string[];
  /** What goes out, and to whom. */
  sends?: string;
  /** Where it leads. */
  next?: string;
  /** On the tests app, not live yet. */
  tests?: boolean;
  /** Pictures of it, from the change log (pushed to tests). */
  shots?: readonly Shot[];
}

interface Path {
  key: string;
  title: string;
  who: string;
  steps: readonly Step[];
}

const QUESTIONS = 'The questions, then Home (see "After the account is made")';

const JOINING: readonly Path[] = [
  {
    key: 'door',
    title: 'The first screen',
    who: 'Anybody opening the club signed out. A device that has signed in before opens on Welcome back instead.',
    steps: [
      {
        screen: 'The SCI Club',
        says: 'Meet peers, mentors, and find SCI events.',
        buttons: ['Log in to your account', 'Request an invite'],
        shots: [both('onboarding-both-door.jpg')],
        next: 'With an invite, a QR code or open joining, the buttons are Join the club and I already have an account. Under them an invite or a live code says who it is from; a code that has expired gets "This invite has expired. Request an invite".',
      },
    ],
  },
  {
    key: 'invite-email',
    title: 'Joining from an emailed invite, at the invited address',
    who: 'Someone who tapped the link in their invite email.',
    steps: [
      {
        screen: 'The SCI Club',
        says: '"<Name>, you have an invite from <inviter>."',
        buttons: ['Join the club', 'I already have an account'],
        shots: [both('onboarding-both-invite-welcome.jpg')],
        next: 'Join the club makes the account at once with the invited address, already confirmed, and goes straight on: no Join screen, nothing emailed. If that fails, Join the club opens with the address filled in.',
      },
      {
        screen: 'Before you join',
        next: QUESTIONS,
        shots: [both('onboarding-both-before-you-join.jpg')],
      },
    ],
  },
  {
    key: 'invite-other',
    title: 'Joining by an invite link or event code, with another email',
    who: 'An emailed invite used with a different address, or a QR code or its link (?from=) that lets people in. Both open on the first screen; these are the steps after Join the club there.',
    steps: [
      {
        screen: 'Join the club',
        says: 'Any address typed. A near-miss of the invited one asks "Did you mean …?" with Use this.',
        buttons: ['Continue'],
        sends:
          'The account is made, but the address is not confirmed yet. An email goes to it at once: Tap to confirm, and This was not me.',
        tests: true,
        shots: [one('2026-12-08-join-email-link-the-email.jpg')],
      },
      { screen: 'Before you join', next: QUESTIONS },
      {
        screen: 'Confirm your email',
        says: '"We emailed a link to <address>. Tap its confirm button, on any device… This screen moves on once you confirm."',
        buttons: ['Resend email', 'Change email'],
        next: 'Moves on by itself once the link is confirmed, then Home. Leaving it unconfirmed, Me shows a Confirm your email card.',
        tests: true,
        shots: [one('2026-12-08-join-email-link-last-screen.jpg')],
      },
      {
        screen: 'Change email',
        says: '"Wrong address? Type the right one. We email a new link, and the old one stops working."',
        buttons: ['Email me a link', 'Keep <address>'],
        tests: true,
        shots: [one('2026-12-08-join-email-link-change.jpg')],
      },
      {
        screen: 'Tap to confirm, in the email',
        says: 'Opens a page that asks once more, so a mail service opening links cannot confirm it.',
        buttons: ['Confirm my email'],
        next: '"Your email is confirmed. Go back to the app: it moves on by itself."',
        tests: true,
        shots: [one('2026-12-08-join-email-link-confirm-page.jpg')],
      },
      {
        screen: 'This was not me, in the email',
        says: 'For whoever really owns the address.',
        buttons: ['This was not me'],
        next: '"We will not use this address." The link stops, no more emails go there, a line goes to Health › Crashes & errors, and the joiner must type another address.',
        tests: true,
        shots: [one('2026-12-08-join-email-not-me-joiner.jpg')],
      },
    ],
  },
  {
    key: 'email-plain',
    title: 'Joining by email with no link or code',
    who: 'Someone typing an address that is on the invite list, or anyone while joining is open.',
    steps: [
      {
        screen: 'Join the club',
        buttons: ['Continue'],
        shots: [both('onboarding-both-join.jpg')],
        sends: 'A "Tap to confirm" email to the address, before the account exists.',
      },
      {
        screen: 'Confirm your email',
        says: '"Tap its button, on any device, to finish joining."',
        buttons: ['Resend email', 'Change email'],
        next: 'Moves on by itself once tapped, to Before you join and the questions.',
      },
      {
        screen: "This email isn't on the list",
        says: 'For an address with no invite.',
        next: 'See "Not invited".',
      },
    ],
  },
  {
    key: 'phone',
    title: 'Joining by number',
    who: 'A texted invite (/join?text=), a number on the invite list, or an event code that lets people in.',
    steps: [
      {
        screen: 'Join the club',
        buttons: ['Text me a code', 'Join with this number (texted invite)'],
        shots: [both('onboarding-both-join.jpg')],
        sends:
          'A texted invite goes straight in. Otherwise a 6-digit code by text, if the number is let in; if not, nothing is sent.',
      },
      {
        screen: 'Check your texts',
        buttons: ['Text it again', 'Use a different number'],
        shots: [both('onboarding-both-check-your-texts.jpg')],
      },
      {
        screen: 'How should we tell you about new messages?',
        says: 'Texts, an email, or both. With an email typed the button is Send the link, which emails Tap to confirm and This was not me.',
        shots: [both('onboarding-both-how-to-tell-you.jpg')],
      },
      { screen: 'Before you join', next: `${QUESTIONS}. No phone question: they gave one.` },
    ],
  },
  {
    key: 'google-apple',
    title: 'Joining with Google or Apple',
    who: 'Under More ways to join. Always makes an account; the invite is checked after.',
    steps: [
      {
        screen: 'Continue with Google / Continue with Apple',
        says: 'On the iPhone Home Screen web app, Google finishes in the browser. The store app uses its own sheets, and puts Apple first.',
        shots: [web('onboarding-web-join-more-ways.jpg'), app('onboarding-app-join-more-ways.jpg')],
      },
      {
        screen: 'Checking your invitation',
        next: 'Invited: Before you join and the questions. Not: see "Not invited".',
      },
    ],
  },
  {
    key: 'blocked',
    title: 'Not invited',
    who: 'An email or number with no invite, or a Google or Apple account whose address has none.',
    steps: [
      {
        screen: "This email isn't on the list / This number isn't on the list",
        says: '"You tried <address>." Nothing is sent.',
        buttons: ['Request an invite', 'Try another email', 'Sign out (Google or Apple)'],
      },
      {
        screen: 'Did you receive an invite under a different email address?',
        says: 'Google or Apple only. A code is emailed only if that address was invited; the screen says the same either way.',
        buttons: ['Send a code', 'Send a new code', 'Use a different address'],
        next: 'The right code moves the invite to this account, then Before you join.',
      },
    ],
  },
  {
    key: 'questions',
    title: 'After the account is made',
    who: 'Everyone who joins. Progress is saved at each step, and the app comes back to it.',
    steps: [
      {
        screen: 'Before you join',
        says: 'The terms.',
        buttons: ['Continue'],
        shots: [both('onboarding-both-before-you-join.jpg')],
      },
      {
        screen: 'What is your name?',
        says: 'Required.',
        shots: [both('onboarding-both-name.jpg')],
      },
      {
        screen: 'Pick a username',
        says: 'Required; suggestions offered.',
        shots: [both('onboarding-both-username.jpg')],
      },
      {
        screen: 'When is your birthday?',
        says: 'Required, 18 or older. Moves on by itself once the year is typed.',
        buttons: ['Finish later — enter the club'],
        shots: [both('onboarding-both-birthday.jpg')],
      },
      {
        screen: 'Your spinal cord (optional)',
        buttons: ['Rather not say', 'Finish later — enter the club'],
        shots: [both('onboarding-both-spinal-cord.jpg')],
      },
      {
        screen: 'Where do you live?',
        buttons: ['Rather not say', 'Finish later — enter the club'],
        shots: [both('onboarding-both-where-you-live.jpg')],
      },
      {
        screen: 'What is your phone number?',
        says: 'Optional. Not asked of those who joined by number.',
        buttons: ['Skip for now'],
        shots: [both('onboarding-both-phone-number.jpg')],
      },
      {
        screen: 'Add a photo?',
        buttons: ['Enter the club', 'Skip for now'],
        shots: [both('onboarding-both-add-a-photo.jpg')],
      },
      {
        screen: 'Confirm your email',
        says: 'Only for an address not confirmed yet (see the second path).',
        tests: true,
      },
      {
        screen: 'Home',
        says: 'Every tab shows its tips the first time. A shared link (an event, a post) opens there instead of Home.',
        tests: true,
      },
    ],
  },
];

const SIGNING_IN: readonly Path[] = [
  {
    key: 'signin-phone',
    title: 'Welcome back, by number',
    who: 'A member signing in with the number on their account.',
    steps: [
      {
        screen: 'Welcome back',
        says: 'Website: "Sign in with a link to your email, a code to your number, or the way you joined." iPhone app: Sign in via browser (no password) on top, then the number; email and the rest under Other ways to sign in.',
        buttons: [
          'Text me a code',
          'Email me a link (website)',
          'More ways to sign in (website)',
          'Sign in via browser, no password (iPhone app)',
          'Other ways to sign in (iPhone app)',
        ],
        next: 'Asks first whether an account has the number.',
        tests: true,
        shots: [web('onboarding-web-welcome-back.jpg'), app('onboarding-app-welcome-back.jpg')],
      },
      {
        screen: 'Check your texts',
        buttons: ['Text it again', 'Use a different number'],
        shots: [both('onboarding-both-check-your-texts.jpg')],
      },
      {
        screen: 'A number only on a profile',
        says: "Given on a profile before codes, never confirmed. Texted a code all the same; typing it makes it the account's number, signs in, and emails the account to say so.",
      },
    ],
  },
  {
    key: 'signin-email',
    title: 'Welcome back, by email',
    who: 'A member signing in with their email.',
    steps: [
      {
        screen: 'Welcome back',
        says: 'In the iPhone app the email box shows after Sign in with email, under Other ways to sign in.',
        buttons: ['Email me a link'],
        sends:
          '"Tap to sign in", from hello@thesciclub.com. Lasts an hour, works once. It also shows a code, for older apps.',
        tests: true,
        shots: [
          web('onboarding-web-welcome-back.jpg'),
          app('onboarding-app-welcome-back-email.jpg'),
        ],
      },
      {
        screen: 'Check your email',
        says: '"Open it on this device to sign in."',
        buttons: ['Resend email', 'Change email'],
        next: 'On an iPhone with the store app, the link opens the app signed in. Anywhere else it opens the browser signed in.',
        tests: true,
        shots: [both('onboarding-both-check-your-email.jpg')],
      },
    ],
  },
  {
    key: 'signin-more',
    title: 'Welcome back, more ways',
    who: 'Under More ways to sign in (website) or Other ways to sign in (iPhone app).',
    steps: [
      {
        screen: 'More ways to sign in / Other ways to sign in',
        buttons: [
          'Sign in with email (iPhone app)',
          'Sign in with a password',
          'Sign in with a passkey (once one is on the device)',
          'Sign in with Google',
          'Sign in with Apple',
        ],
        shots: [
          web('onboarding-web-welcome-back-more-ways.jpg'),
          app('onboarding-app-welcome-back-other-ways.jpg'),
        ],
      },
      {
        screen: 'Welcome back, with a password',
        buttons: ['Sign in', 'Forgot password?', 'Email me a link instead'],
        shots: [both('onboarding-both-welcome-back-password.jpg')],
      },
      {
        screen: 'Forgot your password?',
        buttons: ['Send the link', 'Back to sign in'],
        shots: [both('onboarding-both-forgot-password.jpg')],
      },
      {
        screen: 'Sign in faster next time?',
        says: 'Only after a password sign-in, with no passkey yet. Not now waits 30 days. Never while joining.',
        buttons: ['Set up a passkey', 'Not now'],
      },
    ],
  },
  {
    key: 'no-account',
    title: 'No account',
    who: 'Welcome back with a number or email no account has. Nothing is sent, and it counts in Health › Crashes & errors.',
    steps: [
      {
        screen: 'No account with this number / No account with this email',
        says: '"We couldn\'t find an account with <it>, so no code was sent. Check it for a typo." Then how else they may have joined.',
        buttons: ['Try a different account', 'Request an invite'],
        tests: true,
        shots: [one('2026-12-08-check-account-first-number.jpg')],
      },
    ],
  },
  {
    key: 'request',
    title: 'Request an invite',
    who: 'From the first screen, Welcome back, Not invited or No account (the number or email comes along).',
    steps: [
      {
        screen: 'Request an invite',
        says: 'Name, a number or an email (either is enough), and how they heard about the club.',
        buttons: ['Send request'],
        tests: true,
        shots: [one('2026-12-08-request-invite-either-after.jpg')],
      },
      {
        screen: 'Request sent',
        buttons: ['Done'],
        next: 'Shows under Members › Invites for an administrator to answer.',
      },
      {
        screen: "You're already in",
        says: "A member's email or number gets a sign-in code instead, and no request goes.",
        tests: true,
      },
    ],
  },
];

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mt-6 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em] first:mt-3">
      {children}
    </h2>
  );
}

function OnTests() {
  return (
    <span className="ml-2 inline-block rounded-full bg-gold/25 px-2 py-px align-middle font-bold text-[0.6875rem] text-gold-ink">
      On tests
    </span>
  );
}

function seeLabel(shots: readonly Shot[]): string {
  if (shots.length > 1) return 'See the website and iPhone app';
  return 'See the screen';
}

function StepRow({ step, n, onOpen }: { step: Step; n: number; onOpen: () => void }) {
  return (
    <li className="flex gap-3 border-line border-b px-3 py-2.5 text-[0.8125rem] leading-[1.45] last:border-b-0">
      <span className="w-5 flex-none pt-px text-right font-extrabold font-head text-grey">{n}</span>
      <span className="min-w-0 flex-1">
        <span className="font-bold text-ink">{step.screen}</span>
        {step.tests ? <OnTests /> : null}
        {step.says ? <span className="block text-ink2">{step.says}</span> : null}
        {step.buttons ? (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {step.buttons.map((label) => (
              <span
                key={label}
                className="rounded-[8px] border border-line bg-canvas px-2 py-0.5 font-bold text-[0.75rem] text-emphasis"
              >
                {label}
              </span>
            ))}
          </span>
        ) : null}
        {step.sends ? (
          <span className="mt-1 block text-ink2">
            <span className="font-bold">Sends: </span>
            {step.sends}
          </span>
        ) : null}
        {step.next ? (
          <span className="mt-1 block text-grey">
            <span className="font-bold">Then: </span>
            {step.next}
          </span>
        ) : null}
        {step.shots && step.shots.length > 0 ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={onOpen}
            className="mt-1 flex min-h-[32px] items-center gap-1 font-bold text-[0.75rem] text-emphasis"
          >
            <ImageIcon className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
            <span className="underline underline-offset-2">{seeLabel(step.shots)}</span>
          </button>
        ) : null}
      </span>
    </li>
  );
}

function PathCard({ path }: { path: Path }) {
  // The owner, 2026-12-09, asked that the lists open their pictures in the viewer the flow
  // charts use, not unfolded in the list. It holds every pictured step of this path, opened on
  // the one pressed, so the path can be gone through a screen at a time.
  const pictured = path.steps.filter((step) => step.shots && step.shots.length > 0);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section aria-labelledby={`flow-${path.key}`} className="mt-3">
      <h3 id={`flow-${path.key}`} className="font-bold font-head text-[0.9375rem] text-ink">
        {path.title}
      </h3>
      <p className="mt-0.5 mb-1.5 text-[0.75rem] text-grey leading-[1.45]">{path.who}</p>
      <ol className="overflow-hidden rounded-[14px] border border-line bg-paper">
        {path.steps.map((step, index) => (
          <StepRow
            key={`${step.screen}-${String(index)}`}
            step={step}
            n={index + 1}
            onOpen={() => {
              setOpen(pictured.indexOf(step));
            }}
          />
        ))}
      </ol>
      {open !== null && open >= 0 ? (
        <ScreensViewer
          title={path.title}
          between="the website and the iPhone app"
          open={{ screen: open, shot: 0 }}
          screens={pictured.map((step) => ({
            name: step.screen,
            shots: viewerShots(step.screen, step.shots ?? []),
          }))}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
    </section>
  );
}

export function OnboardingFlowSection() {
  return (
    <div className="pt-3 pb-8">
      <p className="text-[0.8125rem] text-ink2 leading-[1.5]">
        Every way into the club, screen by screen: what each screen says, its buttons, what it sends
        and where it leads. Steps marked <OnTests /> are on the tests app and not live yet. Pictures
        come from the tests app; where the iPhone app differs from the website, both are shown.
      </p>
      <Heading>Flow charts</Heading>
      <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
        One chart per way in, from the first screen down. The words above a box are what the person
        tapped; words in italics are a condition. Press a box with a solid outline to see its
        screen, the website's and the iPhone app's where the two differ. A box with a dashed outline
        has no picture. On a narrow screen, scroll sideways in a chart for all its branches.
      </p>
      <FlowCharts />
      <Heading>Joining, step by step</Heading>
      {JOINING.map((path) => (
        <PathCard key={path.key} path={path} />
      ))}
      <Heading>Signing in, step by step</Heading>
      {SIGNING_IN.map((path) => (
        <PathCard key={path.key} path={path} />
      ))}
    </div>
  );
}
