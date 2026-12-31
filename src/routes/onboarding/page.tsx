import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AccountProblem } from '@/components/account-problem';
import { ResetCode } from '@/components/email-verification';
import { signOut, useAccount } from '@/lib/account';
import { changeEmail } from '@/lib/account-email';
import { markIntroPending } from '@/lib/app-intro';
import { APPLE_RETURN_PARAM, signInWithApple } from '@/lib/apple-sign-in';
import {
  CONFIRMED_PARAM,
  cleanEmail,
  isCloseTo,
  joinWithInviteLink,
  looksLikeEmail,
  NO_ACCOUNT_FOR_EMAIL,
  resendConfirmation,
  sendEmailSignInCode,
  sendPasswordReset,
  signInWithEmail,
  signUpWithEmail,
  verifySignUpCode,
} from '@/lib/auth-email';
import { useBrowserSignIn } from '@/lib/browser-sign-in';
import { describeError } from '@/lib/describe-error';
import { platformWords, surface } from '@/lib/device-check';
import { type EmailProof, emailProofNow, sendEmailLink } from '@/lib/email-proof';
import { lastEmail, rememberEmail, useEmailWait, waitLabel } from '@/lib/email-wait';
import {
  keepPendingRegistration,
  pendingRegistration,
  registeredRecently,
} from '@/lib/event-audience';
import { useGoogleInBrowser } from '@/lib/google-in-browser';
import { googlePhotoUrl } from '@/lib/google-photo';
import {
  GOOGLE_NOT_SIGNED_IN,
  GOOGLE_RETURN_PARAM,
  signInWithGoogle,
  signInWithGoogleToken,
} from '@/lib/google-sign-in';
import {
  captureInviteToken,
  claimHeldInvite,
  forgetInviteToken,
  heldInviteDetails,
  heldInviteFrom,
  heldInviteToken,
  INVITE_PARAM,
} from '@/lib/invite-token';
import { useJoiningIsOpen } from '@/lib/joining';
import { lastWayIn, signedInHereBefore } from '@/lib/last-way-in';
import {
  type NativeResult,
  nativeWaysIn,
  signInWithAppleNatively,
  signInWithGoogleNatively,
} from '@/lib/native-sign-in';
import {
  hasPasskey,
  joinedBefore,
  passkeyAutofill,
  passkeyAutofillAvailable,
  passkeyOfferSnoozed,
  passkeysAvailable,
  registerPasskey,
  signInWithPasskey,
  snoozePasskeyOffer,
  upgradeToPasskeyQuietly,
} from '@/lib/passkeys';
import { formatPhoneInput, toE164 } from '@/lib/phone';
import {
  NO_ACCOUNT_FOR_NUMBER,
  phoneSignInEnabled,
  sendSignInCode,
  verifySignInCode,
} from '@/lib/phone-sign-in';
import { trackAction } from '@/lib/posthog';
import {
  askQrCode,
  captureQrCode,
  claimHeldQrCode,
  codeInvites,
  codeMaker,
  forgetQrCode,
  QR_PARAM,
  type QrCodeDetails,
} from '@/lib/qr-codes';
import { useRedirectTap } from '@/lib/redirect-tap';
import {
  arrivalDestination,
  forgetDestination,
  holdDestination,
  joinedDestination,
  signInDestination,
} from '@/lib/sign-in-destination';
import { smsNumber } from '@/lib/sms-consent';
import { isNative } from '@/lib/standalone';
import { getSupabase } from '@/lib/supabase';
import { agreeToTerms, hasAgreedToTerms } from '@/lib/terms';
import {
  captureTextInvite,
  heldTextInviteDetails,
  joinWithTextInvite,
  randomPassword,
  TEXT_INVITE_PARAM,
  type TextInvite,
} from '@/lib/text-invites';
import { useShownError } from '@/lib/use-shown-error';
import { AgreeStep } from '@/routes/onboarding/agree-step';
import { BlockedScreen } from '@/routes/onboarding/blocked';
import { LinkButton, PrimaryButton, Question, StepFrame, Sub } from '@/routes/onboarding/chrome';
import {
  awaitingEmail,
  type Credentials,
  forgetAwaiting,
  rememberAwaiting,
  useSignInOnceConfirmed,
} from '@/routes/onboarding/confirm-elsewhere';
import { useCountSignIn, useCountWelcome } from '@/routes/onboarding/count-sign-in';
import { NoAccountStep } from '@/routes/onboarding/no-account-step';
import { nameFromMetadata } from '@/routes/onboarding/prefill';
import {
  forgetOnDevice,
  isResumable,
  savedProgress,
  saveOnDevice,
  saveToAccount,
} from '@/routes/onboarding/progress';
import { ProveEmailStep } from '@/routes/onboarding/prove-email-step';
import {
  forgetCodeSent,
  keepCodeSent,
  keptCodeSent,
  RESEND_WAIT,
  resendWaitLeft,
} from '@/routes/onboarding/sign-in-code-sent';
import {
  CheckEmailLinkStep,
  CheckPhoneStep,
  emailWaits,
  ForgotStep,
  JoinStep,
  OtherWaysIn,
  PasskeyOffer,
  SignInStep,
} from '@/routes/onboarding/sign-in-steps';
import {
  BirthdayStep,
  CityStep,
  InjuryStep,
  NameStep,
  PhoneForEventsStep,
  PhotoStep,
  UsernameStep,
  YourEmailStep,
} from '@/routes/onboarding/steps';
import { submitOnboarding } from '@/routes/onboarding/submit-onboarding';
import {
  COUNTED_STEPS,
  canAdvance,
  cityStepDeclined,
  INITIAL_ONBOARDING_DATA,
  injuryStepDeclined,
  type OnboardingData,
  type Step,
  withCityDeclined,
  withInjuryDeclined,
} from '@/routes/onboarding/types';
import { WelcomeScreen } from '@/routes/onboarding/welcome';

/** "Ana" of "Ana Lopez". */
function firstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first === undefined || first === '' ? null : first;
}

/**
 * Joining the club, and signing back in.
 *
 * The order is the security decision in this file. Nobody is told whether an
 * address is on the list until they have *proved* it is theirs: a check that
 * anybody can run against any address would disclose who has a spinal cord
 * injury. So whichever way in someone takes (email and password, once the
 * emailed link has confirmed it; Google; Apple; a passkey) they come out the
 * other side as a signed-in account, and only then does `afterSignIn` ask the
 * database whether that account is invited (my_invite_status) — after first
 * claiming the invite their emailed link carried (claim_invite), if it did.
 *
 * Leftover accounts are allowed: an uninvited address can make an account.
 * That is the cost of never saying, at sign-up, who is invited.
 */

/** `passkey` is after the profile is saved, before Home. */
type Phase = 'wizard' | 'blocked' | 'submitting' | 'passkey-check' | 'passkey' | 'prove';

/** Where the invite check is run from: the doors, before anybody is through. */
const DOORS: Step[] = ['welcome', 'signin', 'forgot', 'join', 'check-email', 'check-phone'];

/** How long ago a code went, in milliseconds, from the seconds left to wait for another. */
const sentAgo = (left = 0) => Math.max(0, RESEND_WAIT - left) * 1000;

/** How long the birthday is read back before the step goes on by itself. */
const BIRTHDAY_PAUSE_MS = 600;

export default function OnboardingPage() {
  const navigate = useNavigate();
  const account = useAccount();
  const [params, setParams] = useSearchParams();
  // Sent from an event's registration to one door (public-event/next-step.tsx).
  const door = (useLocation().state as { door?: unknown } | null)?.door;
  const [phase, setPhase] = useState<Phase>('wizard');
  // Reloaded under Check your email or Check your texts, with the code still
  // to be typed (sign-in-code-sent.ts). An invitation, or being sent to the
  // other door, opens its own screen.
  const [resumed] = useState(() => {
    if ([INVITE_PARAM, QR_PARAM, TEXT_INVITE_PARAM].some((key) => params.has(key))) return null;
    for (const way of ['email', 'phone'] as const) {
      const kept = keptCodeSent(way);
      if (kept?.open && (!door || door === kept.door)) return { way, ...kept };
    }
    return null;
  });
  const [forgot] = useState(() => {
    const kept = lastEmail('forgot');
    return !resumed &&
      !door &&
      kept?.open &&
      ![INVITE_PARAM, QR_PARAM, TEXT_INVITE_PARAM].some((key) => params.has(key))
      ? kept
      : null;
  });
  const resumedEmail = resumed?.way === 'email' ? resumed.to : (forgot?.address ?? null);
  const resumedPhone = resumed?.way === 'phone' ? resumed : null;
  // Just registered for a public event (src/lib/event-audience.ts): the
  // welcome page says so, and joining starts from what they typed.
  const [registered] = useState(pendingRegistration);
  // The welcome page's "You're on our list" only while it is news.
  const [onTheList] = useState(registeredRecently);
  const [data, setData] = useState<OnboardingData>(() =>
    registered
      ? {
          ...INITIAL_ONBOARDING_DATA,
          email: resumedEmail ?? registered.email,
          displayName: registered.name,
          phone: formatPhoneInput(registered.phone),
        }
      : { ...INITIAL_ONBOARDING_DATA, email: resumedEmail ?? '' },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(!!forgot);
  const resetWait = useEmailWait('forgot', data.email);
  const [resendLeft, setResendLeft] = useState(() => (resumed ? resendWaitLeft(resumed.at) : 0));
  const [codeSentAt, setCodeSentAt] = useState(resumed?.at ?? null);
  // "Check your email" serves joining and signing in by a code (the owner,
  // 2026-12-07: codes for email and phone, no passwords).
  const [emailCodeFor, setEmailCodeFor] = useState<'join' | 'signin'>(
    resumedEmail !== null ? 'signin' : 'join',
  );
  // Welcome back by password, for members who have one (the owner, 2026-12-08).
  const [usePassword, setUsePassword] = useState(false);
  // Google, Apple, a passkey and the password, folded under More ways.
  const [moreOpen, setMoreOpen] = useState(false);
  // The iPhone app's Welcome back keeps the email under Other ways to sign
  // in, behind the browser and the number (the owner, 2026-12-09).
  // The last screen of joining by email with a code: the address to confirm.
  const [proveAddress, setProveAddress] = useState<EmailProof | null>(null);
  const [blockedEmail, setBlockedEmail] = useState<string | null>(null);
  // "Text me a code" (lib/phone-sign-in.ts): the number to sign in with, kept
  // apart from data.phone, the event hosts' number with its texts box.
  const [signInPhone, setSignInPhone] = useState(resumedPhone?.to ?? '');
  // No account for the number or address typed: counted in Admin › Errors, and
  // Request an invite offered under it (the owner, 2026-12-08: "log an error and
  // have it in admin when users try to log in with a phone number that is not in
  // the system. Give the user the option to request an invite as well").
  const noAccount =
    error === NO_ACCOUNT_FOR_NUMBER ? 'phone' : error === NO_ACCOUNT_FOR_EMAIL ? 'email' : null;
  useShownError(
    noAccount === 'phone' ? 'sign in: number' : 'sign in: email',
    noAccount ? error : null,
  );
  // The door the code was asked from, for Back and "Use a different number".
  const [phoneDoor, setPhoneDoor] = useState<'signin' | 'join'>(resumedPhone?.door ?? 'signin');
  const [blockedPhone, setBlockedPhone] = useState<string | null>(null);
  // Refused at the join form (20261012040000): no account, so nothing to sign out of.
  const [blockedAtSignUp, setBlockedAtSignUp] = useState(false);
  // The account's Google photo, if any, for the photo step to offer.
  const [googlePhoto, setGooglePhoto] = useState<string | null>(null);

  const set = useCallback((patch: Partial<OnboardingData>) => {
    setData((d) => ({ ...d, ...patch }));
  }, []);

  // Where a shared link was going (the owner, 2026-10-28): from the address,
  // else kept on this device from an earlier visit, through an invite asked
  // for and the invite's own link.
  const [destination] = useState(() => {
    const fromAddress = signInDestination(params.toString());
    if (fromAddress !== '/home') holdDestination(fromAddress);
    return arrivalDestination(params.toString());
  });
  // In the club: on the way there now, so this device keeps it no longer.
  useEffect(() => {
    if (account.status === 'member') forgetDestination();
  }, [account.status]);

  // The invite link's token has to outlive this page (a confirmation email or
  // Google's round trip comes first), so it is kept the moment /join loads.
  const [invited] = useState(() => captureInviteToken(params.toString()) !== null);
  // An administrator's QR code (20261014020000), kept the same way: credit for
  // whoever joins from it, claimed once there is an account.
  const [heldCode] = useState(() => captureQrCode(params.toString()));
  const [cameByCode] = useState(() => params.has(QR_PARAM));
  // A texted invitation's link (20261206120000): Join, with the number it
  // went to filled in and no code to wait for.
  const [heldText, setHeldText] = useState(() => captureTextInvite(params.toString()));
  const [cameByText] = useState(() => params.has(TEXT_INVITE_PARAM));
  const [textInvite, setTextInvite] = useState<TextInvite | null>(null);
  // Who the code is from, for the join screen: "Alfred invited you", or, while
  // joining is closed, who to ask and their email. Null for a code that says
  // nothing (unknown, turned off, its maker no longer an administrator).
  const [fromCode, setFromCode] = useState<QrCodeDetails | null>(null);
  const [codeChecked, setCodeChecked] = useState(heldCode === null);
  // The club answered that the code is not live any more: the first screen
  // says so to whoever just came by it (the owner, 2026-12-10). Not when the
  // club could not be asked, which says nothing of the code.
  const [codeGone, setCodeGone] = useState(false);
  useEffect(() => {
    if (heldCode === null) return;
    void askQrCode(heldCode).then((answer) => {
      setFromCode(answer.details);
      setCodeGone(answer.gone);
      setCodeChecked(true);
    });
  }, [heldCode]);
  // "?by=text" asks for the text code first: the link in the text an
  // administrator sends somebody whose number they put on the list.
  const [textCodeAsked] = useState(() => params.get('by') === 'text');
  // Only what the doors say; the database decides who gets in.
  const joiningOpen = useJoiningIsOpen();
  // An invitation opens on the Welcome screen, which says who it is from (the
  // owner, 2026-11-15); it went straight to joining before. A scanned code or
  // its link does too (the owner, 2026-12-10: "we need to start on the main
  // page as it introduces the app to people. Otherwise it is kind of weird to
  // fall straight on a page asking fro your info"); it went straight to
  // joining until then.
  // A device somebody has signed in on before opens on Welcome back (the owner,
  // 2026-11-15), unless the Welcome screen has news: an event just registered for.
  // A texted invitation opens on the first screen, as an emailed one does:
  // Join the club there goes straight in (the owner, 2026-12-07).
  const [step, setStep] = useState<Step>(() =>
    forgot
      ? 'forgot'
      : resumed
        ? resumed.way === 'email'
          ? 'check-email'
          : 'check-phone'
        : door === 'join'
          ? 'join'
          : cameByCode || cameByText
            ? 'welcome'
            : door === 'signin' || (!registered && signedInHereBefore())
              ? 'signin'
              : 'welcome',
  );
  // Whether to come back to that screen after a reload; nothing once signed in.
  useEffect(() => {
    if (account.status === 'loading' || account.status === 'error') return;
    if (account.status !== 'signed-out') {
      forgetCodeSent('email');
      forgetCodeSent('phone');
      return;
    }
    const showing = {
      email: step === 'check-email' && emailCodeFor === 'signin',
      phone: step === 'check-phone',
    };
    for (const way of ['email', 'phone'] as const) {
      const kept = keptCodeSent(way);
      if (kept && kept.open !== showing[way]) keepCodeSent(way, { ...kept, open: showing[way] });
    }
  }, [account.status, step, emailCodeFor]);
  // Shut again on every screen: Join and Welcome back each start folded.
  const [moreOn, setMoreOn] = useState(step);
  if (moreOn !== step) {
    setMoreOn(step);
    setMoreOpen(false);
  }
  // The number box on top, or the email. Join: the number for everybody but
  // somebody invited by email, whose address is filled in (the owner,
  // 2026-12-06: "Only when invited by email do we show the email up top,
  // pre-filled"). Welcome back: the email, unless they came by a live code or
  // its link, a texted invitation, or asked for a text code.
  const emailInvited = invited || heldInviteToken() !== null;
  const phoneFirst =
    phoneSignInEnabled() &&
    (textCodeAsked ||
      heldText !== null ||
      (step === 'join'
        ? !emailInvited
        : fromCode !== null && (fromCode.admits || fromCode.joiningOpen)));
  // What was just typed, so the link opened on another device lets this one in.
  const [awaiting, setAwaiting] = useState<Credentials | null>(null);
  useSignInOnceConfirmed(step === 'check-email' ? awaiting : null);
  // The address the invitation was sent to, once the club has said, for the Email field.
  const [inviteAddress, setInviteAddress] = useState<string | null>(null);
  // Who the invite is for and from, first names, for the Welcome screen.
  const [inviteNames, setInviteNames] = useState<{ name: string | null; from: string | null }>({
    name: null,
    from: null,
  });
  // Asked once for each token held, including one that arrives while the page is up.
  const askedFromFor = useRef<string | null>(null);
  const askWhoItIsFrom = useCallback(() => {
    const token = heldInviteToken();
    if (token === null || askedFromFor.current === token) return;
    askedFromFor.current = token;
    void heldInviteFrom().then((from) => {
      setInviteNames((now) => ({ ...now, from }));
    });
  }, []);
  // Accepted an event invite on its page (20261114020000): they are going.
  const [goingFromInvite, setGoingFromInvite] = useState(false);
  useEffect(() => {
    if (!params.has(INVITE_PARAM) && !params.has(QR_PARAM) && !params.has(TEXT_INVITE_PARAM)) {
      return;
    }
    // A member is on the way out (the Navigate below). Tidying this page's
    // address would navigate back to /join after it, and a signed-in member
    // who scanned a code bounced between Home and a blank /join (the owner,
    // 2026-12-06). The held code is forgotten for them below.
    if (account.status === 'member' || account.status === 'suspended') return;
    // A texted invitation opens on Welcome, as an emailed invite's link
    // does: Join the club there goes straight in (the owner, 2026-12-07).
    if (params.has(TEXT_INVITE_PARAM)) {
      setHeldText(captureTextInvite(params.toString()));
      setStep((now) => (DOORS.includes(now) ? 'welcome' : now));
    }
    // A link opened while this page is already up (the store app, by a
    // Universal Link) arrives here, not in the first render: keep it too.
    const linked = captureInviteToken(params.toString()) !== null && params.has(INVITE_PARAM);
    const coded = captureQrCode(params.toString()) !== null && params.has(QR_PARAM);
    // A code opens on Welcome, as an invite's link does, which says who it is from.
    if (coded) setStep((now) => (DOORS.includes(now) ? 'welcome' : now));
    else if (linked) {
      setStep((now) => (DOORS.includes(now) ? 'welcome' : now));
      // Signed out only, as the address below; before the answer, that effect asks.
      if (account.status === 'signed-out') askWhoItIsFrom();
    }
    setParams(
      (p) => {
        p.delete(INVITE_PARAM);
        p.delete(QR_PARAM);
        p.delete(TEXT_INVITE_PARAM);
        return p;
      },
      { replace: true },
    );
  }, [params, setParams, askWhoItIsFrom, account.status]);

  // The texted invitation's number, name and who it is from, asked once
  // signed out, into what is still empty. A dead link says nothing.
  const askedText = useRef<string | null>(null);
  useEffect(() => {
    if (account.status !== 'signed-out' || heldText === null || askedText.current === heldText) {
      return;
    }
    askedText.current = heldText;
    void heldTextInviteDetails().then((details) => {
      if (details === null) return;
      setTextInvite(details);
      setSignInPhone((now) => (now.trim() === '' ? details.phone : now));
      setInviteNames((now) => ({ name: firstName(details.name), from: now.from ?? details.from }));
      setData((d) =>
        d.displayName.trim() === '' && details.name ? { ...d, displayName: details.name } : d,
      );
    });
  }, [account.status, heldText]);

  // Asked once, signed out, and only filled in when nothing has been typed yet: a
  // typo in the address is a confirmation email that goes nowhere. It stays a
  // suggestion: the Email field is theirs to change (Decision 3, any address works).
  const analyticsChoice = useRef<(() => void) | null>(null);
  const askedAddress = useRef(false);
  useEffect(() => {
    if (askedAddress.current || account.status !== 'signed-out' || heldInviteToken() === null) {
      return;
    }
    askedAddress.current = true;
    askWhoItIsFrom();
    void heldInviteDetails().then((details) => {
      if (details === null) return;
      const { email: address, name, phone } = details;
      setInviteAddress(address);
      setInviteNames((now) => ({ ...now, name: firstName(name) }));
      setGoingFromInvite(details.eventId !== null && details.status === 'going');
      // Sent from an event's guest list (20261104000000): what they typed
      // when they registered, into whatever is still empty.
      setData((d) => ({
        ...d,
        email: d.email.trim() === '' ? address : d.email,
        displayName: d.displayName.trim() === '' && name ? name : d.displayName,
        phone: d.phone.trim() === '' && phone ? formatPhoneInput(phone) : d.phone,
      }));
      // Welcome back's number too, so I already have an account opens with
      // both filled in (the owner, 2026-12-10: "let's prefill the appropriate
      // field with the e-mail or phone number encoded in the link").
      if (phone) setSignInPhone((now) => (now.trim() === '' ? formatPhoneInput(phone) : now));
      // Kept on the device as their registration would have been, so it
      // outlasts a round trip to Google or Apple, and the event opens once
      // they are in.
      if (details.eventId && !pendingRegistration()) {
        keepPendingRegistration({
          eventId: details.eventId,
          status: details.status ?? 'going',
          name: name ?? '',
          email: address,
          phone: phone ?? '',
        });
      }
    });
  }, [account.status, askWhoItIsFrom]);

  // Somebody with a profile has no use for a held invite, or a held code.
  useEffect(() => {
    if (account.status === 'member' || account.status === 'suspended') {
      forgetInviteToken();
      forgetQrCode();
    }
  }, [account.status]);

  /**
   * Back from a round trip without getting in: Cancel at Google or Apple, or an
   * emailed link that has expired. Once, on the first answer about the account.
   */
  const handledReturn = useRef(false);
  useEffect(() => {
    if (handledReturn.current || account.status === 'loading') return;
    handledReturn.current = true;
    if (account.status !== 'signed-out') return;
    const google = params.get(GOOGLE_RETURN_PARAM) === 'signin';
    const apple = params.get(APPLE_RETURN_PARAM) === 'signin';
    const confirmed = params.get(CONFIRMED_PARAM) === '1';
    const expired = window.location.hash.includes('error_code=');
    if (!google && !apple && !confirmed && !expired) {
      if (resumed) return;
      // A refresh while waiting for the link: the address, not the password.
      const email = awaitingEmail();
      if (email === null) return;
      setData((d) => ({ ...d, email }));
      setStep('signin');
      setNotice('If you opened the link in the email, sign in to go on.');
      return;
    }
    setStep('signin');
    // Its code went with it: the next one asked for is sent.
    if (expired) forgetCodeSent('email');
    if (expired)
      setError('That link has expired or was already used. Sign in, or ask for a new one.');
    else if (google) setError('Google did not sign you in. Try again, or use your email.');
    else if (apple) setError('Apple did not sign you in. Try again, or use your email.');
    else setNotice('Your email is confirmed. Sign in to go on.');
    setParams(
      (p) => {
        for (const key of [GOOGLE_RETURN_PARAM, APPLE_RETURN_PARAM, CONFIRMED_PARAM]) p.delete(key);
        return p;
      },
      { replace: true },
    );
  }, [account.status, params, setParams, resumed]);

  /**
   * Signed in, with no member row: claim the invite the link carried, then ask
   * whether this account is invited. Run on each sign-in while the doors are
   * showing, whichever way it happened.
   */
  /** Where the wizard goes once "Before you join" is agreed. */
  const resumeAfterAgreeing = useRef<Step>('name');
  // Joined by text with no address yet: asked straight after the code for
  // an email or texts, one of them before going on (the owner, 2026-12-06;
  // until then once, skippable, just before the phone number for hosts).
  const [addedEmail, setAddedEmail] = useState('');
  /** The number they signed in with, for the texts box on that screen. */
  const [signInNumber, setSignInNumber] = useState('');
  /** Where that screen goes on to: "Before you join", or the questions. */
  const afterEmail = useRef<Step>('name');
  // Joined by text: no phone-number step, as the number is already the
  // account's (the owner, 2026-12-06). Event hosts get one only if the
  // member adds it on Me.
  const [joinedByText, setJoinedByText] = useState(false);
  const questions: Step[] = joinedByText
    ? COUNTED_STEPS.filter((s) => s !== 'phone')
    : COUNTED_STEPS;
  /** At the first question and not yet past it, for the count alone. */
  const [starting, setStarting] = useState(false);
  useCountWelcome(starting && step === 'name');
  /** Into the questions, at the first or where this account left off. */
  const enterWizard = useCallback((resume: Step) => {
    setStarting(resume === 'name');
    setStep(resume);
    if (resume !== 'name') setNotice('Welcome back. You are where you left off.');
  }, []);
  const afterSignIn = useCallback(async () => {
    setError(null);
    setNotice(null);
    setAwaiting(null);
    forgetAwaiting();
    const supabase = getSupabase();
    const claim = await claimHeldInvite();
    if (claim === 'failed') {
      setError('Could not check your invitation. Try again.');
      return;
    }
    // Credit only: nothing waits on it, and a failure is tried again next time.
    await claimHeldQrCode();
    const statusResult = await supabase.rpc('my_invite_status').single();
    if (statusResult.error) {
      setError(describeError(statusResult.error, 'Could not check whether you are on the list.'));
      return;
    }
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user;
    if (!(statusResult.data as { invited: boolean }).invited) {
      // A phone account's email is '' rather than missing.
      const address = user?.email === undefined || user.email === '' ? null : user.email;
      setBlockedEmail(address);
      setBlockedPhone(address === null && user?.phone ? formatPhoneInput(user.phone) : null);
      // For the request form: a name typed already, else Google's or Apple's.
      setData((d) =>
        d.displayName.trim() ? d : { ...d, displayName: nameFromMetadata(user?.user_metadata) },
      );
      setPhase('blocked');
      return;
    }
    // The name Google or Apple gave, only into an empty box.
    const given = nameFromMetadata(user?.user_metadata);
    // Offered on the photo step, never taken unasked.
    setGooglePhoto(googlePhotoUrl(user));
    // Where this account left off, on this device or another (progress.ts).
    const saved = user?.id ? await savedProgress(user.id) : null;
    setData((d) => {
      const resumed = { ...d, ...saved?.answers };
      return {
        ...resumed,
        displayName: resumed.displayName.trim() ? resumed.displayName : given,
      };
    });
    const byText = Boolean(user?.phone);
    setJoinedByText(byText);
    const left: Step = saved && saved.step !== 'name' ? saved.step : 'name';
    // Left on the phone step before it went: the photo is next.
    const resume: Step = byText && left === 'phone' ? 'photo' : left;
    // "Before you join" first, until this account has agreed to the current
    // terms (src/lib/terms.ts); then on to where it left off.
    const agreed = await hasAgreedToTerms();
    resumeAfterAgreeing.current = resume;
    // A phone account's email is '' rather than missing; one waiting for its
    // link (new_email) has been given already. Asked again on coming back,
    // until there is an address: a tick for texts is kept only with the member.
    if (user?.phone && !user.email && !user.new_email) {
      setSignInNumber(formatPhoneInput(user.phone));
      afterEmail.current = agreed ? resume : 'agree';
      setStep('your-email');
      return;
    }
    if (!agreed) {
      setStep('agree');
      return;
    }
    enterWizard(resume);
  }, [enterWizard]);

  async function submitAgree() {
    setBusy(true);
    setError(null);
    const saveAnalytics = analyticsChoice.current;
    const agreed = await agreeToTerms();
    setBusy(false);
    if (!agreed.ok) {
      setError(agreed.error);
      return;
    }
    saveAnalytics?.();
    enterWizard(resumeAfterAgreeing.current);
  }

  /** Leaving the email screen, for "Before you join" or the questions. */
  function leaveEmailStep() {
    if (afterEmail.current === 'agree') setStep('agree');
    else enterWizard(afterEmail.current);
  }

  /**
   * The address for a phone account, or texts to its number, or both: the
   * link confirms the address, and the questions go on meanwhile.
   */
  async function submitYourEmail() {
    setError(null);
    if (addedEmail.trim() === '') {
      leaveEmailStep();
      return;
    }
    setBusy(true);
    const address = cleanEmail(addedEmail);
    const result = await changeEmail(address);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    leaveEmailStep();
    setNotice(
      `We emailed a link to ${address}. Open it to confirm your email; you can go on meanwhile.`,
    );
  }

  // Kept as it is typed on this device, and on the account each time the
  // wizard moves on, so leaving halfway costs nothing (progress.ts). Only a
  // signed-in account that is not yet a member has anything to keep.
  const keeping = account.status === 'signed-up' && account.userId !== null && phase === 'wizard';
  useEffect(() => {
    if (!keeping || !account.userId || !isResumable(step)) return;
    saveOnDevice(account.userId, step, data);
  }, [keeping, account.userId, step, data]);
  const latest = useRef(data);
  latest.current = data;
  useEffect(() => {
    if (!keeping || !isResumable(step)) return;
    void saveToAccount(step, latest.current);
  }, [keeping, step]);

  // The birthday goes on by itself once the year is typed (the owner,
  // 2026-10-15): the year is the last box, so a whole, adult date is done.
  // Only on typing the year, never on arriving with one already there, or
  // Back from the next step would bounce straight forward again. A moment's
  // wait shows the date read back first, and typing on cancels it.
  const yearOnArrival = useRef<string | null>(null);
  useEffect(() => {
    if (step !== 'birthday') {
      yearOnArrival.current = null;
      return;
    }
    if (yearOnArrival.current === null) {
      yearOnArrival.current = data.birthYear;
      return;
    }
    if (data.birthYear === yearOnArrival.current) return;
    if (data.birthYear.length !== 4 || !canAdvance('birthday', data)) return;
    const timer = window.setTimeout(() => {
      trackAction('onboarding_step_completed');
      setNotice(null);
      setStep('injury');
    }, BIRTHDAY_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [step, data]);

  const gateRan = useRef(false);
  useEffect(() => {
    if (account.status !== 'signed-up') {
      gateRan.current = false;
      return;
    }
    if (phase !== 'wizard' || !DOORS.includes(step) || gateRan.current) return;
    gateRan.current = true;
    setStep('checking');
    void afterSignIn();
  }, [account.status, phase, step, afterSignIn]);

  // The wait before the confirmation link can be asked for again.
  useEffect(() => {
    if (resendLeft <= 0) return;
    const timer = window.setTimeout(() => {
      setResendLeft((n) =>
        step === 'check-email' && emailCodeFor === 'signin' && codeSentAt
          ? resendWaitLeft(codeSentAt)
          : n - 1,
      );
    }, 1000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [resendLeft, step, emailCodeFor, codeSentAt]);

  const count = useCountSignIn(step, account.status === 'signed-out' && phase === 'wizard');
  /** Which of the two this screen is for, for the count alone. */
  function doorNow(): 'login' | 'join' {
    if (step === 'check-email') return emailCodeFor === 'signin' ? 'login' : 'join';
    if (step === 'check-phone') return phoneDoor === 'signin' ? 'login' : 'join';
    return step === 'join' ? 'join' : 'login';
  }

  /** Google's widget picked an account; a session follows and the gate takes over. */
  async function signInWithToken(token: string, nonce: string) {
    setBusy(true);
    setError(null);
    count.started(doorNow());
    const result = await signInWithGoogleToken(token, nonce).catch(() => ({
      ok: false as const,
      error: GOOGLE_NOT_SIGNED_IN,
    }));
    setBusy(false);
    if (!result.ok) {
      count.failed();
      setError(result.error);
    }
  }

  // Not `busy`: the buttons must still work if Google's or Apple's page is closed.
  const goesOut = useRedirectTap();

  async function continueWithGoogle() {
    if (!goesOut()) return;
    setError(null);
    count.started(doorNow());
    const result = await signInWithGoogle();
    // On success the page is already on its way to Google.
    if (!result.ok) {
      count.failed();
      setError(result.error);
    }
  }

  // Each tap that leaves for Apple, for the button's circle (OpeningIcon).
  const [appleTaps, setAppleTaps] = useState(0);

  async function continueWithApple() {
    if (isNative()) return void continueNatively(signInWithAppleNatively);
    if (!goesOut()) return;
    setAppleTaps((n) => n + 1);
    setError(null);
    count.started(doorNow());
    const result = await signInWithApple();
    if (!result.ok) {
      count.failed();
      setError(result.error);
    }
  }

  /** The store app's own sheet; a session follows and the gate takes over. */
  async function continueNatively(signIn: () => Promise<NativeResult>) {
    setBusy(true);
    setError(null);
    count.started(doorNow());
    const result = await signIn().catch(() => ({
      ok: false as const,
      error: 'You were not signed in. Try again, or use your email.',
    }));
    setBusy(false);
    if (!result.ok) {
      // A closed sheet says nothing.
      if (result.error) {
        count.failed();
        setError(result.error);
      }
      return;
    }
    // Apple's name, given once, into an empty box.
    const { name } = result;
    if (name) setData((d) => (d.displayName.trim() ? d : { ...d, displayName: name }));
  }

  const [native] = useState(nativeWaysIn);

  // The email box waits behind a button, unless this device last used it, or
  // the address is already here (an invite's, or one typed before). Not with
  // the number box above it: an email and password on the screen, even below
  // it, had an iPhone open its "Fill Password" sheet on arrival and keep the
  // phone's own number from the number box, which comes first (the owner,
  // 2026-11-30). The button opens it.
  const [emailOpen, setEmailOpen] = useState(
    () =>
      !emailWaits(native) ||
      (phoneSignInEnabled()
        ? heldCode === null && !textCodeAsked && heldText === null
        : lastWayIn() === 'email' || looksLikeEmail(data.email)),
  );
  useEffect(() => {
    if (looksLikeEmail(data.email) && !phoneFirst) setEmailOpen(true);
  }, [data.email, phoneFirst]);
  // With text codes on, the email is open unless the code they came by lets
  // them in, which the club says a moment after the page opens.
  useEffect(() => {
    if (phoneSignInEnabled() && codeChecked && !phoneFirst) setEmailOpen(true);
  }, [codeChecked, phoneFirst]);
  // Arriving on Join with the number on top, the email waits behind its
  // button, as it does for a code, so its box does not take the focus first.
  const doorWas = useRef<Step | null>(null);
  useEffect(() => {
    const was = doorWas.current;
    doorWas.current = step;
    if (step === 'join' && was !== 'join' && phoneFirst) setEmailOpen(false);
  }, [step, phoneFirst]);

  // While the email box is showing on Welcome back, a saved passkey is offered
  // in its suggestions; where the browser cannot, or it is not showing, the
  // button stands in. Not with the number box on the screen: a pending
  // request makes iOS offer the passkey there instead of the phone's own
  // number, even stopped at the touch, and the number comes first (the
  // owner, 2026-11-30).
  const [passkeyAutofillOn, setPasskeyAutofillOn] = useState(false);
  useEffect(() => {
    // The box is always there on Welcome back unless the number is on top.
    // Not with the number box on the screen, as below; Welcome back has it
    // whenever texts sign in (the owner, 2026-12-08).
    if (step !== 'signin' || phoneFirst || phoneSignInEnabled()) return;
    const controller = new AbortController();
    const gone = () => controller.signal.aborted;
    void passkeyAutofillAvailable().then(async (available) => {
      if (!available || gone()) return;
      setPasskeyAutofillOn(true);
      const result = await passkeyAutofill(controller.signal);
      if (gone() || result.ok) return;
      // No more suggestions, so the button stands in for them too.
      setPasskeyAutofillOn(false);
      if (result.error) setError(result.error);
    });
    return () => {
      controller.abort();
      setPasskeyAutofillOn(false);
    };
  }, [step, phoneFirst]);

  async function continueWithPasskey() {
    setBusy(true);
    setError(null);
    count.started(doorNow());
    const result = await signInWithPasskey();
    setBusy(false);
    if (!result.ok && result.error) {
      count.failed();
      setError(result.error);
    }
  }

  // On an iPhone's Home Screen, Google goes by way of Chrome or Safari. Here
  // rather than on the button, so the sign-in is collected on any door.
  const googleInBrowser = useGoogleInBrowser();
  // The iPhone app, signed in by the browser's sign-in. Here too, so it is
  // collected whichever screen the app comes back to. Taken away and brought
  // back the same day (the owner, 2026-12-10: "Yes, bring the button back on
  // tests"): it is how somebody who joined on the website, and got the app
  // from its nudge, signs in to the app with no password.
  const browserSignIn = useBrowserSignIn();

  // Open while the Home Screen app waits on a Google sign-in, so its "Finish in
  // Chrome" is not hidden behind Apple.
  const othersOpen = emailOpen || googleInBrowser?.state.step === 'waiting';

  const ways = {
    busy,
    native,
    appleTaps,
    googleInBrowser,
    browserSignIn,
    onGoogleNative: () => {
      void continueNatively(signInWithGoogleNatively);
    },
    onGoogleToken: (token: string, nonce: string) => {
      void signInWithToken(token, nonce);
    },
    onGoogleRedirect: () => {
      void continueWithGoogle();
    },
    onApple: () => {
      void continueWithApple();
    },
    onPasskey: () => {
      void continueWithPasskey();
    },
    passkeyAutofill: passkeyAutofillOn,
    othersOpen,
    onOthers: () => {
      setEmailOpen((open) => !open);
    },
  };

  /** Welcome back by password: the old way, kept for members who have one. */
  async function submitPasswordSignIn() {
    setBusy(true);
    setError(null);
    setNotice(null);
    count.started('login');
    // Signed in is announced before this resolves; held so the member
    // check waits for the passkey question.
    const suggest = passkeysAvailable() && !passkeyOfferSnoozed();
    if (suggest) setPasskeyHold(true);
    const result = await signInWithEmail(data.email, data.password);
    setBusy(false);
    if (result.ok) {
      set({ password: '' });
      if (suggest) void suggestPasskeyAfterPassword();
      return;
    }
    if (suggest) setPasskeyHold(false);
    if (result.unconfirmed) {
      setAwaiting({ email: data.email, password: data.password });
      rememberAwaiting(data.email);
      setEmailCodeFor('join');
      setStep('check-email');
      setNotice(result.error);
      return;
    }
    count.failed();
    setError(result.error);
  }

  /** Check your email, for the sign-in email sent then. */
  function openSignInEmail(at: number) {
    keepCodeSent('email', { to: cleanEmail(data.email), at, open: true, door: 'signin' });
    setAwaiting(null);
    setCodeSentAt(at);
    setEmailCodeFor('signin');
    setResendLeft(resendWaitLeft(at));
    setStep('check-email');
  }

  /**
   * Welcome back by email: a code to it, typed on "Check your email". Asked
   * again for an address with one on its way, that screen opens and nothing is
   * sent: Resend there is the way to another (the owner, 2026-12-22).
   */
  async function submitSignIn() {
    count.started('login');
    const kept = keptCodeSent('email');
    if (kept?.to === cleanEmail(data.email)) {
      setError(null);
      setNotice(null);
      openSignInEmail(kept.at);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await sendEmailSignInCode(data.email);
    setBusy(false);
    if (!result.ok && result.sentAlready === undefined) {
      count.failed();
      setError(result.error);
      return;
    }
    openSignInEmail(Date.now() - (result.ok ? 0 : sentAgo(result.sentAlready)));
  }

  /**
   * Join by email, with no password to choose (the owner, 2026-12-07): one
   * nobody sees makes the account. Let straight in by a link or a code, the
   * address is confirmed by a code emailed now and typed on the last screen
   * ("that way the delay is not an issue"). Otherwise the sign-up's own code
   * comes first, as before.
   */
  async function submitJoin() {
    setBusy(true);
    setError(null);
    setEmailCodeFor('join');
    count.started('join');
    const password = randomPassword();
    const result = await signUpWithEmail(data.email, password);
    setBusy(false);
    if (!result.ok && result.notInvited) {
      set({ password: '' });
      setBlockedEmail(cleanEmail(data.email));
      setBlockedAtSignUp(true);
      setPhase('blocked');
      return;
    }
    // Their email is kept; Sign in says why it is here.
    if (!result.ok && result.alreadyJoined) {
      set({ password: '' });
      setStep('signin');
      setNotice(result.error);
      return;
    }
    if (!result.ok && result.unconfirmed) {
      setAwaiting({ email: data.email, password });
      rememberAwaiting(data.email);
      setStep('check-email');
      setNotice(result.error);
      return;
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // No email to wait for: the session is here, and the gate takes over as
    // after a code.
    if (result.signedIn) {
      set({ password: '' });
      // Ahead of time, so it is waiting by the last screen. Nothing is sent
      // for an address the link proved already.
      void sendEmailLink().then((result) => {
        if (result === 'sent') rememberEmail('proof', data.email);
      });
      return;
    }
    setAwaiting({ email: data.email, password });
    rememberAwaiting(data.email);
    set({ password: '' });
    setResendLeft(RESEND_WAIT);
    setStep('check-email');
  }

  /** Check your texts, for the code texted then. */
  function openTextedCode(door: 'signin' | 'join', at: number) {
    keepCodeSent('phone', { to: signInPhone, at, open: true, door });
    setPhoneDoor(door);
    setCodeSentAt(at);
    setResendLeft(resendWaitLeft(at));
    setStep('check-phone');
  }

  /**
   * Texts a code from either door; an uninvited number is refused before any
   * text. One on its way to the number from the same door opens its screen
   * and texts nothing, as an email's does.
   */
  async function submitPhone(door: 'signin' | 'join') {
    count.started(door === 'join' ? 'join' : 'login');
    const kept = keptCodeSent('phone');
    if (kept?.door === door && toE164(kept.to) === toE164(signInPhone)) {
      setError(null);
      setNotice(null);
      openTextedCode(door, kept.at);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await sendSignInCode(signInPhone, door);
    setBusy(false);
    if (!result.ok && result.notInvited) {
      count.failed();
      setBlockedEmail(null);
      setBlockedPhone(signInPhone);
      setBlockedAtSignUp(true);
      setPhase('blocked');
      return;
    }
    if (!result.ok && result.sentAlready === undefined) {
      count.failed();
      setError(result.error);
      return;
    }
    openTextedCode(door, Date.now() - (result.ok ? 0 : sentAgo(result.sentAlready)));
  }

  /**
   * Join the club on the first screen (the owner, 2026-12-07): from an
   * emailed invite's link, straight in at its address and on to "Before you
   * join"; from a texted invitation, straight in with its number and on to
   * "How should we tell you". Either refused, or anything else, opens Join.
   */
  const startingJoin = useRef(false);
  async function startJoining() {
    if (startingJoin.current) return;
    startingJoin.current = true;
    setError(null);
    setNotice(null);
    try {
      if (textInvite !== null) {
        // Join opens only to say what went wrong.
        if (!(await submitTextInvite())) setStep('join');
        return;
      }
      if (inviteAddress !== null && heldInviteToken() !== null) {
        setBusy(true);
        count.started('join');
        const joined = await joinWithInviteLink(inviteAddress);
        setBusy(false);
        if (joined) return;
        set({ email: inviteAddress });
      }
      setStep('join');
    } finally {
      startingJoin.current = false;
    }
  }

  /**
   * "Join with this number", from a texted invitation: no code, the link
   * stands for it (20261206120000). Refused (the number already has an
   * account, the link has gone), a code is texted as for any number.
   * False only when it failed with something to say, which Join shows.
   */
  async function submitTextInvite(): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    count.started('join');
    const result = await joinWithTextInvite(signInPhone);
    setBusy(false);
    if (result.ok) return true;
    if ('fallback' in result) {
      setTextInvite(null);
      await submitPhone('join');
      return true;
    }
    setError(result.error);
    return false;
  }

  /** The texted code: a session follows, and the gate takes over as after an email's. */
  async function submitPhoneCode(code: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    count.started(doorNow());
    const result = await verifySignInCode(signInPhone, code);
    setBusy(false);
    if (result.ok) return;
    count.failed();
    // Asked for again, a new one is texted.
    if (result.spent) forgetCodeSent('phone');
    setError(result.error);
  }

  /** The code in the email, typed on Check your email when its link will not do. */
  async function submitEmailCode(code: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    count.started(doorNow());
    const result = await verifySignUpCode(cleanEmail(data.email), code);
    setBusy(false);
    if (!result.ok) {
      count.failed();
      setError(result.error);
    }
  }

  async function resendPhone() {
    if (busy || resendLeft > 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await sendSignInCode(signInPhone, phoneDoor);
    setBusy(false);
    if (!result.ok && result.sentAlready === undefined) {
      setError(result.error);
      return;
    }
    openTextedCode(phoneDoor, Date.now() - (result.ok ? 0 : sentAgo(result.sentAlready)));
    if (result.ok) setNotice('Texted again.');
  }

  // Something to join with: an invite's link, a texted invitation, a code,
  // an event registration, or joining open to all. Without one, the first
  // screen and Welcome back offer logging in and asking for an invite, not
  // Join (the owner, 2026-12-07).
  const mayJoin =
    joiningOpen ||
    registered !== null ||
    invited ||
    heldInviteToken() !== null ||
    heldCode !== null ||
    heldText !== null ||
    textCodeAsked;
  const phoneWay = (door: 'signin' | 'join') =>
    phoneSignInEnabled()
      ? {
          phone: signInPhone,
          setPhone: setSignInPhone,
          onSend: () => {
            void submitPhone(door);
          },
          first: phoneFirst,
          ...(door === 'join' && textInvite
            ? {
                invitedNumber: textInvite.phone,
                onJoin: () => {
                  void submitTextInvite();
                },
              }
            : {}),
        }
      : null;

  async function submitForgot() {
    if (resetWait.seconds > 0) {
      setForgotSent(true);
      rememberEmail('forgot', data.email, resetWait.at);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await sendPasswordReset(data.email);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    resetWait.sent();
    setForgotSent(true);
  }

  async function resend() {
    if (busy || resendLeft > 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    if (emailCodeFor === 'signin') {
      const sent = await sendEmailSignInCode(data.email);
      setBusy(false);
      if (!sent.ok && sent.sentAlready === undefined) {
        setError(sent.error);
        return;
      }
      openSignInEmail(Date.now() - (sent.ok ? 0 : sentAgo(sent.sentAlready)));
      if (sent.ok) setNotice('Sent again.');
      return;
    }
    const result = await resendConfirmation(data.email);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setResendLeft(RESEND_WAIT);
    setNotice('Sent again. Look in spam if it does not arrive.');
  }

  /**
   * After a password, an account with no passkey gets one suggested: the
   * browser saves one quietly where it can, else "Sign in faster next
   * time?", not again for 30 days after Not now (the owner, 2026-10-27).
   * Only once it has joined: not while joining, nor on the sign-in that
   * finishes it (the owner, 2026-11-14: "let's not collect the passkey until
   * after the second time the user signs in").
   */
  const [passkeyHold, setPasskeyHold] = useState(false);
  async function suggestPasskeyAfterPassword() {
    setPhase('passkey-check');
    try {
      if ((await hasPasskey()) !== false) return;
      if (!(await joinedBefore())) return;
      if (await upgradeToPasskeyQuietly()) return;
      setPhase('passkey');
    } catch {
      // Not worth stopping a sign-in over: on to the club.
    } finally {
      setPhase((now) => (now === 'passkey-check' ? 'wizard' : now));
      setPasskeyHold(false);
    }
  }

  /**
   * `patch` is for "Skip for now", which must submit without the photograph
   * it skips. It used to `set` the file away and then call this, but this
   * reads `data` from the same render, so the file went up anyway.
   */
  async function finish(patch: Partial<OnboardingData> = {}) {
    setPhase('submitting');
    const result = await submitOnboarding({ ...data, ...patch });
    if (!result.ok) {
      setPhase('wizard');
      // A refused photograph is answered on the photo step, whichever
      // button finished: "Finish later" from the city carries a photograph
      // chosen and then gone back past. The file is let go, so the tile
      // shows "+" rather than a preview of something that is not stored.
      if (result.photoRefused) {
        set({ photoFile: null, photoPreviewUrl: null });
        setStep('photo');
      }
      if (result.usernameRefused) {
        set({ usernameChecked: '' });
        setStep('username');
      }
      setError(result.error ?? 'Could not finish signing up.');
      return;
    }
    trackAction('onboarding_completed');
    if (account.userId) {
      forgetOnDevice(account.userId);
      // Each tab then shows its tips the first time it opens (the owner, 2026-12-03).
      markIntroPending(account.userId);
    }
    // Let in by a link or a code: confirming the address by its emailed link
    // is the last screen (the owner, 2026-12-07, and a link since
    // 2026-12-08). Unread, the account goes on, and Me asks again.
    const unproven = await emailProofNow();
    if (unproven !== null && unproven !== 'failed') {
      setProveAddress(unproven);
      setError(null);
      setNotice(null);
      setPhase('prove');
      return;
    }
    // No notifications question here (the owner, 2026-10-14): most people
    // join in a browser before they install the app, so asking now asks the
    // wrong place. The installed app asks once as it opens (AskOnOpening), and
    // Me → Settings has the switch.
    // No passkey offer either (the owner, 2026-11-14): it waits for a later
    // sign-in with a password. Me → Sign-in has it meanwhile.
    // Joining ends on Home, unless a shared link was being followed.
    void navigate(joinedDestination(destination), { replace: true });
  }

  if (account.status === 'error') return <AccountProblem account={account} />;

  // Before the check below: the row now exists, and should the account be
  // read again meanwhile, this screen must not vanish under a tap.
  if (phase === 'passkey-check') {
    return (
      <main className="grid h-dvh place-items-center bg-canvas">
        <Loader2 className="h-6 w-6 animate-spin text-grey" aria-label="Signing in…" />
      </main>
    );
  }
  if (phase === 'prove' && proveAddress !== null) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-[480px] bg-canvas px-[18px] pt-[max(24px,env(safe-area-inset-top))] pb-[max(28px,env(safe-area-inset-bottom))]">
        <ProveEmailStep
          initial={proveAddress}
          onProved={() => {
            void navigate(joinedDestination(destination), { replace: true });
          }}
        />
      </main>
    );
  }
  if (phase === 'passkey') {
    // Only after a sign-in now: the usual checks below decide where to go.
    const leave = () => {
      setPhase('wizard');
    };
    return (
      <PasskeyOffer
        busy={busy}
        error={error}
        onAdd={() => {
          setBusy(true);
          setError(null);
          void registerPasskey().then((result) => {
            setBusy(false);
            if (result.ok) leave();
            else if (result.error) setError(result.error);
          });
        }}
        onSkip={() => {
          snoozePasskeyOffer();
          leave();
        }}
      />
    );
  }

  // Somebody who already finished has no business being asked again.
  // 'suspended' comes here too. /profile and /profile/details live outside the
  // shell and send a non-member to /join, so without this a suspended member
  // bounced to the welcome screen — which invites them to join a club they are
  // already in. Sending them into the shell lands them on the screen that
  // explains the pause.
  if (account.status === 'suspended') return <Navigate to="/home" replace />;
  if (account.status === 'member' && !passkeyHold) {
    return <Navigate to={destination} replace />;
  }

  if (phase === 'blocked') {
    return (
      <BlockedScreen
        email={blockedEmail}
        phone={blockedPhone}
        name={data.displayName}
        signedIn={!blockedAtSignUp}
        fromCode={fromCode}
        onProved={() => {
          setBlockedEmail(null);
          setStep('checking');
          setPhase('wizard');
          void afterSignIn();
        }}
        onTryAnother={() => {
          if (blockedAtSignUp) {
            // The invite link, if any, stays held: it may still be good for the
            // address they try next.
            setBlockedAtSignUp(false);
            setBlockedEmail(null);
            if (blockedPhone !== null) setSignInPhone('');
            else set({ email: '' });
            setBlockedPhone(null);
            setPhase('wizard');
            setStep(blockedPhone !== null ? phoneDoor : 'join');
            return;
          }
          void signOut().then(() => {
            forgetInviteToken();
            setPhase('wizard');
            setStep('signin');
            setBlockedEmail(null);
            setBlockedPhone(null);
            set({ password: '' });
          });
        }}
      />
    );
  }

  if (step === 'welcome') {
    return (
      <WelcomeScreen
        mayJoin={mayJoin}
        joiningOpen={joiningOpen}
        invite={
          invited || heldInviteToken() !== null || textInvite !== null
            ? inviteNames
            : fromCode !== null && codeInvites(fromCode)
              ? { name: null, from: codeMaker(fromCode) }
              : null
        }
        checkingInvite={heldCode !== null && !codeChecked}
        expiredInvite={cameByCode && codeGone}
        registered={onTheList ? registered : null}
        plainVisit={
          registered === null &&
          !invited &&
          heldInviteToken() === null &&
          !cameByCode &&
          heldCode === null &&
          !cameByText &&
          heldText === null &&
          !textCodeAsked
        }
        onJoin={() => {
          void startJoining();
        }}
        onSignIn={() => {
          setStep('signin');
        }}
      />
    );
  }

  const back: Record<Step, Step | undefined> = {
    welcome: undefined,
    signin: 'welcome',
    forgot: 'signin',
    join: 'welcome',
    'check-email': emailCodeFor === 'signin' ? 'signin' : 'join',
    'check-phone': phoneDoor,
    // No way back past a confirmed account: it already exists.
    checking: undefined,
    // Signs out, as Back from the first question does: see leaveForAnotherAccount.
    agree: undefined,
    // Signs out, as from the first question.
    'your-email': undefined,
    // Back from the first question signs out, for another account: see
    // leaveForAnotherAccount.
    name: undefined,
    username: 'name',
    birthday: 'username',
    injury: 'birthday',
    city: 'injury',
    phone: 'city',
    photo: joinedByText ? 'city' : 'phone',
  };

  /**
   * Where the way out appears. The birthday included, once it is a valid one:
   * name, username and age are the answers a row cannot be written without, so
   * the moment all are in, the rest is optional and there is no reason to make
   * somebody click Continue first to be told so.
   *
   * Everything after them is nullable in the schema — `level_range` has a
   * 'Not sure yet' value, `exact_level`, `injury_date`, `city`, `state`, the
   * phone and the photograph are all optional — and Me is where they get
   * filled in. The phone step has its own, plainer, Skip.
   */
  const SKIPPABLE: Step[] = ['birthday', 'injury', 'city', 'photo'];

  /** The doors take an address, not a question's answer. */
  function doorReady(): boolean {
    if (step === 'signin')
      return looksLikeEmail(data.email) && (!usePassword || data.password !== '');
    if (step === 'join') return looksLikeEmail(data.email);
    if (step === 'forgot') return looksLikeEmail(data.email);
    if (step === 'checking') return error !== null;
    return false;
  }

  /**
   * Back from the first question (the owner, 2026-10-15): there is nothing
   * before it but the account itself, so Back signs out and opens the doors,
   * where somebody who used the wrong account chooses another. What they
   * typed stays saved for this account (progress.ts), should they come back.
   */
  function leaveForAnotherAccount() {
    setError(null);
    setNotice(null);
    void signOut().then(() => {
      setData(INITIAL_ONBOARDING_DATA);
      setStep('welcome');
    });
  }

  const n = questions.includes(step) ? questions.indexOf(step) + 1 : null;
  const ready =
    step === 'your-email'
      ? addedEmail.trim() === ''
        ? data.textsTo !== ''
        : looksLikeEmail(addedEmail)
      : DOORS.includes(step) || step === 'checking'
        ? doorReady()
        : canAdvance(step, data);
  const previous = back[step];
  const working = busy || phase === 'submitting';

  /** What finishing this step does. Shared by the button and by Enter. */
  function advance() {
    if (!ready || working) return;
    if (step === 'signin') return void (usePassword ? submitPasswordSignIn() : submitSignIn());
    if (step === 'join') return void submitJoin();
    if (step === 'forgot') return void (forgotSent ? undefined : submitForgot());
    if (step === 'checking') {
      gateRan.current = false;
      return void afterSignIn();
    }
    if (step === 'agree') return void submitAgree();
    if (step === 'your-email') return void submitYourEmail();
    if (step === 'photo') return void finish();
    const next = questions[questions.indexOf(step) + 1];
    if (next) {
      setStarting(false);
      trackAction('onboarding_step_completed');
      setNotice(null);
      setStep(next);
    }
  }

  const primaryLabel =
    step === 'photo'
      ? 'Enter the club'
      : step === 'signin'
        ? usePassword
          ? 'Sign in'
          : keptCodeSent('email')?.to === cleanEmail(data.email)
            ? 'Enter existing code or resend'
            : 'Email me a link'
        : step === 'join'
          ? 'Continue'
          : step === 'forgot' || (step === 'your-email' && addedEmail.trim() !== '')
            ? 'Send the link'
            : step === 'checking'
              ? 'Try again'
              : 'Continue';

  // Welcome back's email button is under the email, above the number
  // (SignInStep), not down here.
  const showPrimary =
    step !== 'signin' &&
    step !== 'check-email' &&
    step !== 'check-phone' &&
    !(step === 'forgot' && forgotSent) &&
    !(step === 'checking' && !error);

  // A number or address with no account: a screen of its own, not a line
  // under the box (the owner, 2026-12-08).
  if (noAccount) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-[480px] bg-canvas px-[18px] pt-[max(24px,env(safe-area-inset-top))] pb-[max(28px,env(safe-area-inset-bottom))]">
        <NoAccountStep
          kind={noAccount}
          shown={noAccount === 'phone' ? signInPhone : data.email.trim()}
          onTryAnother={() => {
            setError(null);
            setNotice(null);
            if (noAccount === 'phone') setSignInPhone('');
            else set({ email: '' });
            setStep('signin');
          }}
          onRequestInvite={() => {
            void navigate('/request-invite', {
              state: noAccount === 'phone' ? { phone: signInPhone } : { email: data.email.trim() },
            });
          }}
        />
      </main>
    );
  }

  return (
    <StepFrame
      key={step === 'check-email' ? 'email-code' : 'onboarding'}
      stepNumber={n}
      totalSteps={questions.length}
      onSubmit={advance}
      trialMap={step === 'agree' && !error && !notice ? '/join/agree' : undefined}
      onBack={
        step === 'agree' || step === 'name'
          ? leaveForAnotherAccount
          : previous
            ? () => {
                setError(null);
                setNotice(null);
                if (forgotSent) rememberEmail('forgot', data.email, resetWait.at, false);
                setForgotSent(false);
                setStep(previous);
              }
            : undefined
      }
      footer={
        <>
          {error ? (
            <p role="alert" className="mb-2.5 text-[0.8125rem] text-destructive leading-[1.45]">
              {error}
            </p>
          ) : null}
          {notice && step !== 'signin' ? (
            <p role="status" className="mb-2.5 text-[0.8125rem] text-ink2 leading-[1.45]">
              {notice}
            </p>
          ) : null}
          {showPrimary ? (
            <PrimaryButton disabled={!ready || working}>
              {working ? <Loader2 className="h-4 w-4 animate-spin" /> : primaryLabel}
            </PrimaryButton>
          ) : null}
          {step === 'signin' || step === 'join' ? (
            <OtherWaysIn
              mode={step}
              ways={ways}
              open={moreOpen}
              onToggle={() => {
                setMoreOpen((open) => !open);
              }}
              onPassword={
                step === 'signin' && !usePassword
                  ? () => {
                      setUsePassword(true);
                      setMoreOpen(false);
                      setError(null);
                    }
                  : null
              }
            />
          ) : null}
          {/* Once the birthday is in, everything left is optional — the
              schema says so — so the rest of the wizard is answerable later
              from Me.

              "Finish later" rather than "Skip for now" anywhere but the
              photo: it skips the remaining questions and enters the club, and
              "skip" on its own reads as skipping only the step in front of
              you. */}
          {/* On the birthday step only once the date is a real, adult one:
              skipping with nothing in it would write a row the database
              refuses, and the refusal would arrive as a sentence about a
              trigger. */}
          {/* "Rather not say" on the injury step, at the owner's request, and
              the same thing the survey offers on every screen: a decline is an
              answer, and a profile made of decisions is finished.
           *
           * It is not "Finish later" and the two have to stay apart. Finish
           * later abandons the whole of the rest of the wizard; this answers
           * this one page and goes on to the next.
           *
           * It declines the level and the date together, the way the survey
           * declines a screen. Complete-or-incomplete is not included: 'Do not
           * know' is already on that list as a real answer. */}
          {/* Declining moves straight on (the owner, 2026-10-01): it is an
              answer, and pressing Continue after it was a second press for
              the same thing. What was entered is cleared, so the row does not
              hold a level beside a decline of it. Back shows the tick, and
              pressing it again takes the decline back. */}
          {step === 'injury' ? (
            <LinkButton
              onClick={() => {
                const declining = !injuryStepDeclined(data);
                set({
                  declined: withInjuryDeclined(data, declining),
                  ...(declining
                    ? { exactLevel: null, injuryYear: '', injuryMonth: '', injuryDay: '' }
                    : {}),
                });
                if (declining) setStep('city');
              }}
            >
              {injuryStepDeclined(data) ? 'Rather not say ✓' : 'Rather not say'}
            </LinkButton>
          ) : null}
          {/* The same for where they live: both halves, as the details form
              declines them, and on to the phone. */}
          {step === 'city' ? (
            <LinkButton
              onClick={() => {
                const declining = !cityStepDeclined(data);
                set({
                  declined: withCityDeclined(data, declining),
                  ...(declining ? { city: '', state: '', zip: '' } : {}),
                });
                if (declining) setStep(joinedByText ? 'photo' : 'phone');
              }}
            >
              {cityStepDeclined(data) ? 'Rather not say ✓' : 'Rather not say'}
            </LinkButton>
          ) : null}
          {step === 'phone' ? (
            <LinkButton
              onClick={() => {
                set({ phone: '', smsConsent: false });
                setStep('photo');
              }}
            >
              Skip for now
            </LinkButton>
          ) : null}
          {SKIPPABLE.includes(step) && (step !== 'birthday' || ready) ? (
            <LinkButton
              onClick={() => {
                const skipped = step === 'photo' ? { photoFile: null, photoPreviewUrl: null } : {};
                set(skipped);
                void finish(skipped);
              }}
            >
              {step === 'photo' ? 'Skip for now' : 'Finish later — enter the club'}
            </LinkButton>
          ) : null}
          {/* The text code, for those who do not get it first. */}
          {/* Landing on the wrong door should not mean starting over. With
              nothing to join with, Welcome back offers the request instead. */}
          {step === 'signin' && !mayJoin ? (
            <LinkButton
              onClick={() => {
                void navigate('/request-invite');
              }}
            >
              No account? Request an invite
            </LinkButton>
          ) : step === 'signin' || step === 'join' ? (
            <LinkButton
              onClick={() => {
                setStep(step === 'join' ? 'signin' : 'join');
                setError(null);
                setNotice(null);
              }}
            >
              {step === 'signin' ? 'New here? Join the club' : 'Already a member? Sign in'}
            </LinkButton>
          ) : null}
          {step === 'signin' && import.meta.env.VITE_APP_BUILT ? (
            <p className="mt-1 text-center text-[0.75rem] text-grey">
              Last updated{' '}
              {new Date(`${import.meta.env.VITE_APP_BUILT}Z`).toLocaleString('en-US', {
                timeZone: 'America/Los_Angeles',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                timeZoneName: 'short',
              })}
              {` · ${platformWords(surface(), navigator.userAgent, navigator.maxTouchPoints)}`}
            </p>
          ) : null}
          {step === 'forgot' && forgotSent ? (
            <LinkButton
              onClick={() => {
                rememberEmail('forgot', data.email, resetWait.at, false);
                setForgotSent(false);
                setStep('signin');
              }}
            >
              Back to sign in
            </LinkButton>
          ) : null}
        </>
      }
    >
      {step === 'signin' ? (
        <SignInStep
          data={data}
          set={set}
          ways={ways}
          phoneWay={phoneWay('signin')}
          notice={notice}
          emailButton={{
            label: primaryLabel,
            disabled: !ready,
            working,
            // Back from the password (under More ways, right under Sign in,
            // the owner, 2026-12-08).
            onLinkInstead: usePassword
              ? () => {
                  set({ password: '' });
                  setUsePassword(false);
                  setError(null);
                }
              : null,
          }}
          emailWay={{
            usePassword,
            onForgot: () => {
              setError(null);
              setStep('forgot');
            },
          }}
        />
      ) : null}
      {step === 'forgot' ? <ForgotStep data={data} set={set} sent={forgotSent} /> : null}
      {step === 'forgot' && forgotSent ? (
        <>
          <ResetCode email={data.email} />
          <button
            type="button"
            disabled={busy || resetWait.seconds > 0}
            className="min-h-[44px] font-bold text-emphasis disabled:text-grey"
            onClick={() => {
              void submitForgot();
            }}
          >
            {resetWait.seconds ? waitLabel(resetWait.seconds) : 'Resend email'}
          </button>
        </>
      ) : null}
      {step === 'join' ? (
        <JoinStep
          data={data}
          set={set}
          ways={ways}
          phoneWay={phoneWay('join')}
          invited={invited || heldInviteToken() !== null || textInvite !== null}
          inviteFrom={inviteNames.from}
          goingFromInvite={goingFromInvite}
          joiningOpen={joiningOpen}
          fromCode={fromCode}
          inviteAddress={
            inviteAddress !== null && cleanEmail(data.email) === inviteAddress
              ? inviteAddress
              : null
          }
          closeTo={
            inviteAddress !== null && isCloseTo(data.email, inviteAddress) ? inviteAddress : null
          }
        />
      ) : null}
      {/* Welcome back by email: a link, or its code (the owner, 2026-12-08, 2026-12-10). */}
      {step === 'check-email' && emailCodeFor === 'signin' ? (
        <CheckEmailLinkStep
          email={cleanEmail(data.email)}
          sentAt={codeSentAt}
          what="sign in"
          secondsLeft={resendLeft}
          busy={busy}
          onResend={() => {
            void resend();
          }}
          onCode={(code) => {
            void submitEmailCode(code);
          }}
          onChangeAddress={() => {
            setError(null);
            setNotice(null);
            setStep('signin');
          }}
        />
      ) : null}
      {step === 'check-email' && emailCodeFor !== 'signin' ? (
        <CheckEmailLinkStep
          email={cleanEmail(data.email)}
          title="Confirm your email"
          what="finish joining"
          anyDevice
          secondsLeft={resendLeft}
          busy={busy}
          onResend={() => {
            void resend();
          }}
          onCode={(code) => {
            void submitEmailCode(code);
          }}
          onChangeAddress={() => {
            setError(null);
            setNotice(null);
            setAwaiting(null);
            forgetAwaiting();
            setStep('join');
          }}
        />
      ) : null}
      {step === 'check-phone' ? (
        <CheckPhoneStep
          phone={signInPhone}
          sentAt={codeSentAt}
          secondsLeft={resendLeft}
          busy={busy}
          onResend={() => {
            void resendPhone();
          }}
          onChangeNumber={() => {
            setError(null);
            setNotice(null);
            setStep(phoneDoor);
          }}
          onCode={(code) => {
            void submitPhoneCode(code);
          }}
        />
      ) : null}
      {step === 'checking' ? (
        <>
          <Question>Checking your invitation</Question>
          <Sub>One moment.</Sub>
        </>
      ) : null}
      {step === 'agree' ? <AgreeStep submit={analyticsChoice} /> : null}
      {step === 'your-email' ? (
        <YourEmailStep
          email={addedEmail}
          setEmail={setAddedEmail}
          number={signInNumber}
          texts={data.textsTo !== ''}
          setTexts={(texts) => {
            set({ textsTo: texts ? (smsNumber(signInNumber) ?? '') : '' });
          }}
        />
      ) : null}
      {step === 'name' ? <NameStep data={data} set={set} /> : null}
      {step === 'username' ? <UsernameStep data={data} set={set} /> : null}
      {step === 'birthday' ? <BirthdayStep data={data} set={set} /> : null}
      {step === 'injury' ? <InjuryStep data={data} set={set} /> : null}
      {step === 'city' ? <CityStep data={data} set={set} /> : null}
      {step === 'phone' ? <PhoneForEventsStep data={data} set={set} /> : null}
      {step === 'photo' ? (
        <PhotoStep
          data={data}
          googlePhotoUrl={googlePhoto}
          set={(patch) => {
            // Another photograph chosen after a refusal: the sentence was
            // about the last one.
            if ('photoFile' in patch) setError(null);
            set(patch);
          }}
        />
      ) : null}
    </StepFrame>
  );
}
