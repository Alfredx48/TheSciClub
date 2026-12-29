import { ChevronDown, ClipboardPaste, KeyRound, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BrowserSignInButton } from '@/components/browser-sign-in-button';
import { GoogleButton } from '@/components/google-button';
import { GoogleInBrowserButton } from '@/components/google-in-browser-button';
import { OpeningIcon } from '@/components/opening-icon';
import { PasswordReveal } from '@/components/password-reveal';
import { appleSignInEnabled } from '@/lib/apple-sign-in';
import { CODE_LENGTH, CONFIRMATION_FROM } from '@/lib/auth-email';
import type { BrowserSignIn } from '@/lib/browser-sign-in';
import type { GoogleInBrowser } from '@/lib/google-in-browser';
import { currentInstallPlatform } from '@/lib/install';
import type { NativeWaysIn } from '@/lib/native-sign-in';
import { passkeyRemembered, passkeysAvailable } from '@/lib/passkeys';
import { formatPhoneInput, isCompletePhone } from '@/lib/phone';
import { PHONE_CODE_LENGTH } from '@/lib/phone-sign-in';
import { codeInvites, codeMaker, type QrCodeDetails } from '@/lib/qr-codes';
import { isNative } from '@/lib/standalone';
import { cn } from '@/lib/utils';
import {
  Field,
  Fine,
  LinkButton,
  Question,
  Sub,
  useAutoFocus,
  useRevealFooterOnKeyboard,
} from '@/routes/onboarding/chrome';
import { Divider } from '@/routes/onboarding/steps';
import type { OnboardingData } from '@/routes/onboarding/types';

/**
 * The doors: sign in, join, forgot password, and the "check your email" wait.
 *
 * Which door somebody came through changes the wording and nothing else.
 * Where they end up is decided by what is true of their account afterwards
 * (page.tsx, `afterSignIn`), so Join for somebody who already has a profile
 * simply lets them in.
 *
 * Apple and passkeys are shown only when their switches are on
 * (VITE_APPLE_SIGN_IN, VITE_PASSKEYS), and a passkey only in a browser that
 * can use one. Both show together, and which goes on top depends on the device
 * (`appleFirst`). The store app signs in to them natively instead
 * (lib/native-sign-in.ts), on an iPhone, Apple first; where it cannot, it
 * shows neither.
 *
 * "Text me a code" is offered on both doors when VITE_PHONE_SIGN_IN is on
 * (lib/phone-sign-in.ts); unset, `phoneWay` is null and nothing changes. It
 * goes first only for somebody who came by a live QR code or its link, which
 * needs no invite, or who asks for it by the link under the button; for
 * everybody else the email comes first (the owner, 2026-12-06).
 */

interface FieldsProps {
  data: OnboardingData;
  set: (patch: Partial<OnboardingData>) => void;
}

interface WaysIn {
  busy: boolean;
  /** What the store app offers natively; both false on the website. */
  native: NativeWaysIn;
  onGoogleNative: () => void;
  onGoogleToken: (token: string, nonce: string) => void;
  onGoogleRedirect: () => void;
  /** The iPhone Home Screen app's way to Google, through Chrome or Safari; null elsewhere. */
  googleInBrowser: GoogleInBrowser | null;
  /** The iPhone app signed in by the browser's sign-in; null elsewhere. */
  browserSignIn: BrowserSignIn | null;
  onApple: () => void;
  /** Taps that have left for Apple, for the button's circle. */
  appleTaps: number;
  onPasskey: () => void;
  /** A saved passkey is offered in the email box, so no button for it. */
  passkeyAutofill: boolean;
  /** The email box is showing. */
  othersOpen: boolean;
  onOthers: () => void;
}

/** The code box, on the join screen and the refused one. */
export const CODE_INPUT =
  'mt-1.5 w-full rounded-[13px] border-[1.6px] border-line bg-paper px-3.5 py-3 text-center font-bold font-head text-[1.5rem] text-ink tracking-[0.4em] outline-none focus:border-emphasis disabled:opacity-60';

const SOCIAL_BUTTON =
  'mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] font-bold font-head text-[0.9375rem] disabled:opacity-50';

const APPLE_SYSTEM_FONT = { fontFamily: '-apple-system, system-ui, sans-serif' };

/**
 * Google and Apple show together wherever Apple is switched on (the owner,
 * 2026-11-03: an iPhone, then Android too), and the email box is the one thing
 * behind a button. Android once led with Google alone and kept Apple under
 * "Other ways".
 */
/** Where both show, whether Apple goes on top: on an iPhone or iPad. */
function appleFirst(): boolean {
  return isNative() || currentInstallPlatform().startsWith('ios');
}

/**
 * Whether the email box waits behind a button (the owner, 2026-11-02: Google or
 * Apple first, and the password for those who ask). Not where there is nothing
 * else to offer, or only one way, as in the store app with one of the two.
 */
export function emailWaits(native: NativeWaysIn): boolean {
  return !isNative() || (native.apple && native.google);
}

/** Whether a door shows Google or Apple at all. */
function offersSocial(native: NativeWaysIn): boolean {
  return !isNative() || native.apple || native.google;
}

/** Google's "G", as its branding guidelines put it on the button. */
function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** Apple's logo, which its guidelines put on the button. */
function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-current" aria-hidden="true">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

function SocialButtons({
  mode,
  ways,
  emailButton = true,
}: {
  mode: 'signin' | 'join';
  ways: WaysIn;
  /** The button that opens the email box; Welcome back shows the box itself. */
  emailButton?: boolean;
}) {
  const native = isNative();
  const appleOn = native ? ways.native.apple : appleSignInEnabled();
  const googleOn = !native || ways.native.google;
  const { othersOpen, onOthers } = ways;
  const label = mode === 'signin' ? 'Sign in with' : 'Continue with';

  const google = (
    <div className="mt-2">
      {native ? (
        <button
          type="button"
          disabled={ways.busy}
          onClick={ways.onGoogleNative}
          className={cn(SOCIAL_BUTTON, 'mt-0 border border-[#747775] bg-white text-[#1F1F1F]')}
        >
          <GoogleLogo />
          {label} Google
        </button>
      ) : ways.googleInBrowser ? (
        <GoogleInBrowserButton
          google={ways.googleInBrowser}
          label={mode === 'signin' ? 'Sign in with Google' : 'Continue with Google'}
          disabled={ways.busy}
        />
      ) : (
        <GoogleButton
          text={mode === 'signin' ? 'signin_with' : 'continue_with'}
          prompt={mode === 'signin'}
          disabled={ways.busy}
          fallbackLabel={mode === 'signin' ? 'Sign in with Google' : 'Continue with Google'}
          onToken={ways.onGoogleToken}
          onFallback={ways.onGoogleRedirect}
        />
      )}
    </div>
  );
  // In the app, Apple's sheet opens over the page: no circle, and Apple's
  // own system font, as its guidelines ask of a button drawn by the app.
  const apple = (
    <button
      type="button"
      disabled={ways.busy}
      onClick={ways.onApple}
      className={`${SOCIAL_BUTTON} bg-black text-white`}
      style={native ? APPLE_SYSTEM_FONT : undefined}
    >
      <OpeningIcon taps={native ? 0 : ways.appleTaps}>
        <AppleLogo />
      </OpeningIcon>
      {label} Apple
    </button>
  );

  // The store app with only one of the two: that one, and no email button.
  if (native && !(appleOn && googleOn)) return appleOn ? apple : googleOn ? google : null;

  return (
    <>
      {mode === 'signin' && passkeysAvailable() && !ways.passkeyAutofill && passkeyRemembered() ? (
        <button
          type="button"
          disabled={ways.busy}
          onClick={ways.onPasskey}
          className={`${SOCIAL_BUTTON} bg-action text-white`}
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          Sign in with a passkey
        </button>
      ) : null}
      {!appleOn ? (
        google
      ) : appleFirst() ? (
        <>
          {apple}
          {google}
        </>
      ) : (
        <>
          {google}
          {apple}
        </>
      )}
      {/* Only while the email is closed: open, it said the same as the line
          under it (2026-12-06). */}
      {othersOpen || !emailButton ? null : (
        <button
          type="button"
          aria-expanded={false}
          onClick={onOthers}
          className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-1 rounded-[13px] border-[1.6px] border-line font-bold font-head text-[0.9375rem] text-emphasis"
        >
          {/* Named for what it opens (the owner, 2026-11-03). */}
          {mode === 'signin' ? 'Sign in with email' : 'Join with email'}
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </>
  );
}

/** "Text me a code", when VITE_PHONE_SIGN_IN is on. */
export interface PhoneWay {
  phone: string;
  setPhone: (phone: string) => void;
  onSend: () => void;
  /** Above every other way in; else only by the link under the button. */
  first: boolean;
  /**
   * A texted invitation's number (20261206120000): while the box holds it,
   * "Join with this number", with no code.
   */
  invitedNumber?: string;
  onJoin?: () => void;
}

const NO_FORM = 'mobile-none';

/**
 * The number and its button, above every other way in (the owner,
 * 2026-10-13). Its own button, not the footer's, which is the email's. The
 * line under it keeps signing in apart from the club's texts.
 */
function PhoneWayIn({
  way,
  busy,
  mode,
}: {
  way: PhoneWay;
  busy: boolean;
  mode: 'signin' | 'join';
}) {
  const ready = isCompletePhone(way.phone);
  // The number the invitation was texted to: the link stands for the code.
  const noCode = mode === 'join' && way.onJoin !== undefined && way.phone === way.invitedNumber;
  const go = noCode ? way.onJoin : way.onSend;
  return (
    <div className="mt-4">
      <label htmlFor="mobile" className="block font-bold text-[0.8125rem] text-ink">
        Mobile number
      </label>
      {/* No "signin" in its id or name: with it, Safari on an iPhone took the
          box for a login's user name and offered the saved email or passkey
          over the phone's own number. A trial of four ways on the test site
          showed that word was it (the owner, 2026-11-30). */}
      <Field
        id="mobile"
        // In no form at all: an id that names nothing. Inside the screen's
        // form, iOS offered the saved email password; in a form of its own,
        // it took the box for the user name of a username-first login and
        // offered the saved email there, both over the phone's own number
        // (the owner, 2026-11-30). Enter sends, as a form would.
        form={NO_FORM}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (ready && !busy) go?.();
        }}
        name="mobile"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="(408) 555-0112"
        value={way.phone}
        onChange={(e) => {
          way.setPhone(formatPhoneInput(e.target.value));
        }}
      />
      <button
        type="button"
        disabled={busy || !ready}
        onClick={go}
        className={`${SOCIAL_BUTTON} bg-action text-white`}
      >
        {noCode ? 'Join with this number' : 'Text me a code'}
      </button>
      {noCode ? (
        <Fine>
          Your invitation was texted to this number, so there’s no code to wait for. Joining does
          not sign you up for the club’s texts.
        </Fine>
      ) : null}
      {/* No small print under Text me a code (the owner, 2026-12-08), on
          either door. */}
    </div>
  );
}

/** What Welcome back says: the email comes first now (the owner, 2026-12-08). */
const SIGN_IN_HINT =
  'Sign in with a link to your email, a code to your number, or the way you joined.';

/** Welcome back's email: a code to it, or the password for those who have one. */
export interface EmailWay {
  usePassword: boolean;
  onForgot: () => void;
}

/**
 * The iPhone app's Welcome back: the browser first, back again (the owner,
 * 2026-12-10: "Yes, bring the button back on tests"), then the email, then the
 * number.
 */
const BROWSER_HINT =
  'Sign in through your browser, with a link to your email, or a code to your number.';
const BROWSER_NO_PHONE_HINT = 'Sign in through your browser or with a link to your email.';

function signInHint(browser: boolean, phone: boolean): string {
  if (!browser) return SIGN_IN_HINT;
  return phone ? BROWSER_HINT : BROWSER_NO_PHONE_HINT;
}

/** Welcome back's email button, right under the email (the owner, 2026-12-10). */
export interface EmailButton {
  label: string;
  disabled: boolean;
  working: boolean;
  /** With the password open: back to the link, under Sign in. */
  onLinkInstead: (() => void) | null;
}

export function SignInStep({
  data,
  set,
  ways,
  notice,
  phoneWay = null,
  emailWay,
  emailButton,
}: FieldsProps & {
  ways: WaysIn;
  notice: string | null;
  phoneWay?: PhoneWay | null;
  emailWay: EmailWay;
  emailButton: EmailButton;
}) {
  // The email first, with its own button under it, then the number (the
  // owner, 2026-12-10: "Can we also move the e-mail above the phone? I think
  // we should prioritize e-mail.."). In the iPhone app, the browser above
  // both: somebody who joined on the website gets the app from its nudge and
  // signs in here with no password (the owner, 2026-12-10: "people will
  // create an account in their browser. Get a nudge to download the app and
  // download it. Ideally sign in is easy there"). Google and Apple under
  // them, below the fold.
  const browser = ways.browserSignIn;
  return (
    <>
      <Question>Welcome back</Question>
      <Sub>{signInHint(browser !== null, phoneWay !== null)}</Sub>
      {/* No Terms line (the owner, 2026-12-08: "They already went over it in
          onboarding"): anybody who has not agreed, somebody new by Google or
          Apple included, is shown Before you join after signing in. */}
      {notice ? (
        <p role="status" className="mt-3 text-[0.84375rem] text-ink2 leading-[1.5]">
          {notice}
        </p>
      ) : null}
      {browser ? (
        <>
          <BrowserSignInButton signIn={browser} disabled={ways.busy} />
          <Divider>or</Divider>
        </>
      ) : null}
      {/* No focus with the browser or the number there: neither box is the
          one to start in, and the keyboard would cover them. */}
      <SignInFields
        data={data}
        set={set}
        emailWay={emailWay}
        passkeyAutofill={ways.passkeyAutofill}
        focus={!phoneWay && !browser}
      />
      <div className="mt-4">
        {/* The number's blue, on the website too (the owner, 2026-12-10: "Yes,
            match them"): empty, the gold one looked fainter than Text me a
            code under it, and the email is the one to lead. In the app it is
            also not a second gold button under the browser's. */}
        <button
          type="submit"
          disabled={emailButton.disabled || emailButton.working}
          className={`${SOCIAL_BUTTON} bg-action text-white`}
        >
          {emailButton.working ? <Loader2 className="h-4 w-4 animate-spin" /> : emailButton.label}
        </button>
        {emailButton.onLinkInstead ? (
          <LinkButton onClick={emailButton.onLinkInstead}>Email me a link instead</LinkButton>
        ) : null}
      </div>
      {phoneWay ? (
        <>
          <Divider>or</Divider>
          <PhoneWayIn way={phoneWay} busy={ways.busy} mode="signin" />
        </>
      ) : null}
    </>
  );
}

/**
 * Google, Apple, a passkey and, on Welcome back, the password: folded under
 * one button below the code's (the owner, 2026-12-08: "Hide the sign in with
 * apple and google under more ways to sign in. Including the passsword.
 * Mimic this page on the Join the club page").
 */
export function OtherWaysIn({
  mode,
  ways,
  open,
  onToggle,
  onPassword = null,
  onEmail = null,
  other = false,
}: {
  mode: 'signin' | 'join';
  ways: WaysIn;
  open: boolean;
  onToggle: () => void;
  /** Welcome back's password, while the code is the way shown; null elsewhere. */
  onPassword?: (() => void) | null;
  /** The iPhone app's Welcome back: the email, while the browser is first. */
  onEmail?: (() => void) | null;
  /** "Other ways to sign in": the iPhone app's Welcome back, email open or not. */
  other?: boolean;
}) {
  const social = offersSocial(ways.native);
  if (!social && !onPassword && !onEmail) return null;
  return (
    // Not what the keyboard's footer reveal scrolls to.
    <div className="mt-2" data-below-fold="true">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="mx-auto flex min-h-[44px] items-center gap-1 font-bold font-head text-[0.9375rem] text-emphasis"
      >
        {other
          ? 'Other ways to sign in'
          : mode === 'signin'
            ? 'More ways to sign in'
            : 'More ways to join'}
        <ChevronDown
          className={cn('h-4 w-4 transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="mt-1 pb-3">
          {onEmail ? (
            <button
              type="button"
              onClick={onEmail}
              className={`${SOCIAL_BUTTON} border-[1.6px] border-grey text-emphasis`}
            >
              Sign in with email
            </button>
          ) : null}
          {onPassword ? (
            <button
              type="button"
              onClick={onPassword}
              className={`${SOCIAL_BUTTON} border-[1.6px] border-grey text-emphasis`}
            >
              Sign in with a password
            </button>
          ) : null}
          {social ? <SocialButtons mode={mode} ways={ways} emailButton={false} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Here, not in SignInStep, so it takes the focus as it appears. A code to the
 * address (the owner, 2026-12-07), or the password for members who have one:
 * the old way stays for them (the owner, 2026-12-08: "we need to maintain the
 * old login options for legacy reasons so keep the password option").
 */
function SignInFields({
  data,
  set,
  emailWay,
  passkeyAutofill,
  focus,
}: FieldsProps & { emailWay: EmailWay; passkeyAutofill: boolean; focus: boolean }) {
  const { usePassword, onForgot } = emailWay;
  // Its button is right under it, so no footer to bring up over the keyboard.
  const emailRef = useAutoFocus(focus && usePassword);
  const contact = !usePassword && !passkeyAutofill;
  return (
    <>
      <label htmlFor="email" className="mt-5 block font-bold text-[0.8125rem] text-ink">
        Email
      </label>
      <Field
        ref={emailRef}
        id="email"
        type="email"
        inputMode="email"
        name={contact ? 'email' : 'username'}
        data-signin-contact={contact ? '' : undefined}
        autoComplete={contact ? 'email' : 'username webauthn'}
        autoCapitalize="none"
        placeholder="you@example.com"
        value={data.email}
        onChange={(e) => {
          set({ email: e.target.value });
        }}
      />
      {usePassword ? (
        <>
          <label htmlFor="password" className="mt-4 block font-bold text-[0.8125rem] text-ink">
            Password
          </label>
          <PasswordReveal what="password" className="mt-2.5">
            {(input) => (
              <Field
                {...input}
                id="password"
                autoComplete="current-password"
                value={data.password}
                onChange={(e) => {
                  set({ password: e.target.value });
                }}
              />
            )}
          </PasswordReveal>
          <button
            type="button"
            onClick={onForgot}
            className="mt-1 flex min-h-[44px] items-center font-bold text-[0.875rem] text-emphasis"
          >
            Forgot password?
          </button>
        </>
      ) : (
        <Fine>We email you a link and a code to sign in with.</Fine>
      )}
    </>
  );
}

export function JoinStep({
  data,
  set,
  ways,
  invited,
  goingFromInvite = false,
  inviteAddress,
  closeTo = null,
  joiningOpen = false,
  fromCode = null,
  inviteFrom = null,
  phoneWay = null,
}: FieldsProps & {
  ways: WaysIn;
  phoneWay?: PhoneWay | null;
  invited: boolean;
  /** Who the invite is from (20261115170000), once the club has said. */
  inviteFrom?: string | null;
  /** They accepted an event invite on its page, so they are going (20261114020000). */
  goingFromInvite?: boolean;
  inviteAddress: string | null;
  /** The invited address, when what is typed looks like a slip on the way to it. */
  closeTo?: string | null;
  /** Anybody can join right now (20261014000000). */
  joiningOpen?: boolean;
  /** The administrator's QR code they came by (20261014020000), if it says anything. */
  fromCode?: QrCodeDetails | null;
}) {
  // With the number box on top, the line under the heading names it first.
  const way = phoneWay ? 'Join with your phone number or an email' : 'Join with any email';
  // Came by an invite, a texted one or a live code: who it is from comes
  // first, in bold (the owner, 2026-12-07: "If the person came from an invite
  // link, we should say at the top, you got an invite from X").
  return (
    <>
      <Question>Join the club</Question>
      <Sub>
        {invited && goingFromInvite ? (
          `Invite accepted: you’re going. ${way} to finish. What you entered is saved for the next steps.`
        ) : invited ? (
          <InviteFrom from={inviteFrom} way={way} />
        ) : fromCode && codeInvites(fromCode) ? (
          // An org admin's code lets them in while it is live (20261028960000).
          <InviteFrom from={codeMaker(fromCode)} way={way} />
        ) : fromCode ? (
          <AskForInvite who={fromCode} />
        ) : joiningOpen ? (
          `Anybody can join right now. ${way}.`
        ) : (
          <InvitationOnly byNumber={phoneWay?.first === true} />
        )}
      </Sub>
      {/* As Welcome back (the owner, 2026-12-08: "Mimic this page on the Join
          the club page"): the two boxes, and no Terms line, since Before you
          join asks everybody who has not agreed. */}
      {phoneWay ? (
        <>
          <PhoneWayIn way={phoneWay} busy={ways.busy} mode="join" />
          <Divider>or</Divider>
        </>
      ) : null}
      <JoinFields
        data={data}
        set={set}
        inviteAddress={inviteAddress}
        closeTo={closeTo}
        focus={!phoneWay}
      />
    </>
  );
}

/** Here, not in JoinStep, so the box takes the focus as it appears. */
function JoinFields({
  data,
  set,
  inviteAddress,
  closeTo,
  focus,
}: FieldsProps & { inviteAddress: string | null; closeTo: string | null; focus: boolean }) {
  // The invited address is already in: selecting it would let the first key
  // wipe it out.
  const [addressIn] = useState(() => inviteAddress !== null && data.email.trim() !== '');
  const emailRef = useAutoFocus<HTMLInputElement>(focus && !addressIn);
  const emailLabel = useRef<HTMLLabelElement>(null);
  useRevealFooterOnKeyboard(emailLabel);
  return (
    <>
      <label
        ref={emailLabel}
        htmlFor="email"
        className="mt-5 block font-bold text-[0.8125rem] text-ink"
      >
        Email
      </label>
      <Field
        ref={emailRef}
        id="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        placeholder="you@example.com"
        value={data.email}
        onChange={(e) => {
          set({ email: e.target.value });
        }}
      />
      {/* The link lets them in whatever they sign up with, so it says that,
          not which address to use (the owner, 2026-12-06). */}
      {inviteAddress !== null ? (
        <Fine>You’re invited, so this email or any other works.</Fine>
      ) : null}
      {closeTo !== null ? (
        <p role="status" className="mt-2 text-[0.84375rem] text-ink leading-[1.4]">
          Did you mean <b className="break-all">{closeTo}</b>?{' '}
          <button
            type="button"
            onClick={() => {
              set({ email: closeTo });
            }}
            className="min-h-[36px] font-bold text-emphasis underline underline-offset-2"
          >
            Use this
          </button>
        </p>
      ) : null}
      {/* No password (the owner, 2026-12-07): the address is confirmed by an
          emailed link, not a code (the owner, 2026-12-08). */}
      <Fine>We email you a link to confirm it. Nothing to type.</Fine>
    </>
  );
}

export function ForgotStep({ data, set, sent }: FieldsProps & { sent: boolean }) {
  const emailRef = useAutoFocus();
  if (sent) {
    return (
      <>
        <Question>Check your email</Question>
        <Sub>
          If {data.email.trim()} has an account, we sent a six-digit code and a link to choose a new
          password. Look in spam if it does not arrive in a minute.
        </Sub>
      </>
    );
  }
  return (
    <>
      <Question>Forgot your password?</Question>
      <Sub>Enter your email and we will send you a link to choose a new one.</Sub>
      <label htmlFor="email" className="mt-5 block font-bold text-[0.8125rem] text-ink">
        Email
      </label>
      <Field
        ref={emailRef}
        id="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        placeholder="you@example.com"
        value={data.email}
        onChange={(e) => {
          set({ email: e.target.value });
        }}
      />
    </>
  );
}

/** So a code from an earlier email or text is not mistaken for this one. */
function SentAt({ what, at }: { what: 'Email' | 'Text'; at: number | null }) {
  if (at === null) return null;
  return (
    <p className="mt-4 text-[0.875rem] text-ink leading-[1.5]">
      {what} sent at{' '}
      <b>{new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</b>
    </p>
  );
}

/**
 * Waiting for an emailed link (the owner, 2026-12-08: "With e-mails let's use
 * links ... verify e-mail by clicking link in e-mail. With a resend e-mail
 * button or change e-mail button"). The link signs in, or confirms, wherever
 * it is opened, and this screen goes on by itself when it is opened in this
 * browser. The same email carries a code, typed here when the link does not
 * work (the owner, 2026-12-10: "Could we have a backup, click the link or
 * enter this code ... If they have issues with the link then they can just
 * enter the 6 digit code?"): opened in another app or on another device.
 */
export function CheckEmailLinkStep({
  email,
  title = 'Check your email',
  what,
  secondsLeft,
  busy,
  onResend,
  onChangeAddress,
  onCode,
  from = CONFIRMATION_FROM,
  anyDevice = false,
  sentAt = null,
}: {
  email: string;
  /** When it was sent, in milliseconds, where the page keeps that. */
  sentAt?: number | null;
  /**
   * Joining: the link can be opened anywhere, and this screen goes on by
   * itself (useSignInOnceConfirmed). Signing in, it signs in where it opens.
   */
  anyDevice?: boolean;
  /** The sender, when it is known: Auth's emails, not the club's own (prove-email). */
  from?: string | null;
  title?: string;
  /** After "Tap it to": "sign in", "finish joining". */
  what: string;
  secondsLeft: number;
  /** Off while sending: the wait starts only once the server answers. */
  busy: boolean;
  onResend: () => void;
  onChangeAddress: () => void;
  /** The email's code, typed whole: checked at once. */
  onCode: (code: string) => void;
}) {
  const [code, setCode] = useState('');
  const [pasteProblem, setPasteProblem] = useState<string | null>(null);
  // Copied from the email by pressing and holding the code (the owner,
  // 2026-12-10: "add the paste button and the hint"). Not where the browser
  // cannot read the clipboard; Safari asks with its own Paste bubble first.
  const canPaste =
    typeof navigator !== 'undefined' &&
    'clipboard' in navigator &&
    typeof navigator.clipboard.readText === 'function';
  async function paste() {
    setPasteProblem(null);
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setPasteProblem('Could not paste. Type the code instead.');
      return;
    }
    const found = new RegExp(`\\b\\d{${CODE_LENGTH}}\\b`).exec(text.replace(/[\s-]/g, ''));
    const digits = found?.[0] ?? text.replace(/\D/g, '');
    if (digits.length !== CODE_LENGTH) {
      setPasteProblem(
        `No ${CODE_LENGTH}-digit code was copied. In the email, press and hold the code, then tap Copy.`,
      );
      return;
    }
    setCode(digits);
    onCode(digits);
  }
  return (
    <>
      <Question>{title}</Question>
      <Sub>
        We emailed a link and a code to <b className="text-ink">{email}</b>
        {from ? (
          <>
            , from <b className="text-ink">{from}</b>
          </>
        ) : null}
        .{' '}
        {anyDevice
          ? `Tap the button in it, on any device, to ${what}, or enter its ${CODE_LENGTH}-digit code below. This screen moves on once you confirm.`
          : `Tap the button in it on this device to ${what}, or enter its ${CODE_LENGTH}-digit code below to go straight in.`}{' '}
        Look in spam if it does not arrive in a minute.
      </Sub>
      <SentAt what="Email" at={sentAt} />
      <label htmlFor="email-code" className="mt-5 block font-bold text-[0.8125rem] text-ink">
        Code from the email
      </label>
      <input
        id="email-code"
        name="code"
        type="text"
        pattern={`[0-9]{${CODE_LENGTH}}`}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={CODE_LENGTH + 2}
        value={code}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH);
          setCode(next);
          if (next.length === CODE_LENGTH) onCode(next);
        }}
        className={CODE_INPUT}
      />
      {canPaste ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void paste();
          }}
          className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis disabled:opacity-50"
        >
          <ClipboardPaste aria-hidden className="size-5" />
          Paste code
        </button>
      ) : null}
      {pasteProblem ? (
        <p role="status" className="mt-2 font-bold text-[0.875rem] text-ink leading-[1.5]">
          {pasteProblem}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy || secondsLeft > 0}
        onClick={onResend}
        className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis disabled:opacity-50"
      >
        {busy ? 'Sending…' : secondsLeft > 0 ? `Resend email in ${secondsLeft}s` : 'Resend email'}
      </button>
      <button
        type="button"
        onClick={onChangeAddress}
        className="mt-1 flex min-h-[44px] w-full items-center justify-center font-bold text-[0.875rem] text-emphasis"
      >
        Change email
      </button>
    </>
  );
}

/** The texted code (lib/phone-sign-in.ts): typed whole, it is checked at once. */
export function CheckPhoneStep({
  phone,
  sentAt,
  secondsLeft,
  busy,
  onResend,
  onChangeNumber,
  onCode,
}: {
  phone: string;
  /** When it was texted, in milliseconds. */
  sentAt: number | null;
  secondsLeft: number;
  busy: boolean;
  onResend: () => void;
  onChangeNumber: () => void;
  onCode: (code: string) => void;
}) {
  const [code, setCode] = useState('');
  const codeRef = useAutoFocus();
  return (
    <>
      <Question>Check your texts</Question>
      <Sub>
        We texted a {PHONE_CODE_LENGTH}-digit code to <b className="text-ink">{phone}</b>. Type it
        here to carry on.
      </Sub>
      <SentAt what="Text" at={sentAt} />
      <label htmlFor="phone-code" className="mt-5 block font-bold text-[0.8125rem] text-ink">
        Code from the text
      </label>
      <input
        ref={codeRef}
        id="phone-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={PHONE_CODE_LENGTH}
        value={code}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, '').slice(0, PHONE_CODE_LENGTH);
          setCode(next);
          if (next.length === PHONE_CODE_LENGTH) onCode(next);
        }}
        className={CODE_INPUT}
      />
      <button
        type="button"
        disabled={busy || secondsLeft > 0}
        onClick={onResend}
        className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis disabled:opacity-50"
      >
        {busy ? 'Sending…' : secondsLeft > 0 ? `Text it again in ${secondsLeft}s` : 'Text it again'}
      </button>
      <button
        type="button"
        onClick={onChangeNumber}
        className="mt-1 flex min-h-[44px] w-full items-center justify-center font-bold text-[0.875rem] text-emphasis"
      >
        Use a different number
      </button>
    </>
  );
}

/** After the questions: the offer, when the switch is on and the browser can. */
export function PasskeyOffer({
  busy,
  error,
  onAdd,
  onSkip,
}: {
  busy: boolean;
  error: string | null;
  onAdd: () => void;
  onSkip: () => void;
}) {
  return (
    <main className="mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-canvas">
      <div className="flex-1 overflow-y-auto px-[18px] pt-12">
        <h1 className="font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          Sign in faster next time?
        </h1>
        <p className="mt-2.5 text-[0.8875rem] text-ink2 leading-[1.52]">
          Use Face ID or your fingerprint next time, instead of typing a password.
        </p>
        {error ? (
          <p role="alert" className="mt-3 text-[0.8125rem] text-destructive leading-[1.45]">
            {error}
          </p>
        ) : null}
      </div>
      <footer className="flex-none px-[18px] pt-3 pb-[max(22px,env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={busy}
          onClick={onAdd}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] bg-gold font-bold font-head text-on-gold text-[0.9375rem] disabled:opacity-50"
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          Set up a passkey
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="mt-1 flex min-h-[44px] w-full items-center justify-center font-bold text-[0.875rem] text-emphasis"
        >
          Not now
        </button>
      </footer>
    </main>
  );
}

/** "You got an invite from Morgan." in bold, then the ways in. */
function InviteFrom({ from, way }: { from: string | null; way: string }) {
  return (
    <>
      <b className="text-ink">{from ? `You got an invite from ${from}.` : 'You got an invite.'}</b>{' '}
      {way}.
    </>
  );
}

/**
 * While joining is closed (the owner, 2026-10-28): said plainly and in bold,
 * with a way to ask for an invite (/request-invite, 20261029030000).
 */
export function InvitationOnly({
  invitedLine = true,
  byNumber = false,
}: {
  invitedLine?: boolean;
  /** The number box is on top: the number comes first here too (the owner, 2026-12-07). */
  byNumber?: boolean;
}) {
  return (
    <>
      <b className="text-ink">Joining is by invitation only.</b>
      {invitedLine
        ? byNumber
          ? ' Use the phone number or email address you were invited at, or open the link in your invitation.'
          : ' Use the email address you were invited at, or open the link in your invitation.'
        : null}{' '}
      <b className="text-ink">
        If you have not received an invitation you can{' '}
        <Link to="/request-invite" className="text-emphasis underline">
          request one
        </Link>
        .
      </b>
    </>
  );
}

/**
 * A QR code scanned while joining is closed (20261014020000): it lets nobody
 * in, so it says who to ask, with the email they chose to show. The owner,
 * 2026-10-14: "Ask Alfred for an invite. Email: …".
 */
export function AskForInvite({ who }: { who: QrCodeDetails }) {
  return (
    <>
      Joining is by invitation right now. Ask {who.inviterName ?? 'whoever sent you the link'} for
      an invite.
      {who.contactEmail ? (
        <>
          {' '}
          Email:{' '}
          <a
            href={`mailto:${who.contactEmail}`}
            className="break-all font-bold text-emphasis underline"
          >
            {who.contactEmail}
          </a>
        </>
      ) : null}
    </>
  );
}
