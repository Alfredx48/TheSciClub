import {
  Activity,
  type ComponentType,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppNav } from '@/components/app-nav';
import { AskAfterSending } from '@/components/ask-after-sending';
import { BackLineProvider, BackTrail } from '@/components/back-line';
import { DebugPanel } from '@/components/debug-panel';
import { DisplaySheetProvider, useOpenDisplaySheet } from '@/components/display-sheet';
import { InstalledApp } from '@/components/installed-app';
import { NativeShell } from '@/components/native-shell';
import { OutOfStepNotice } from '@/components/out-of-step-notice';
import { RequireMember } from '@/components/require-member';
import { UpdateNudge } from '@/components/update-nudge';
import { UpdateRequired } from '@/components/update-required';
import { AccessibilityProvider, useForceLight } from '@/lib/accessibility';
import { useAccount } from '@/lib/account';
import { AnnounceProvider } from '@/lib/announce';
import { tabTipsDue } from '@/lib/app-intro';
import { useUpdateRequired } from '@/lib/app-update';
import { nameScreen } from '@/lib/back-trail';
import { useHeatmapMode } from '@/lib/heatmap-mode';
import { LeaveHomeScreenHandoff } from '@/lib/home-screen-handoff';
import { currentInstallPlatform, isHandheld } from '@/lib/install';
import {
  keptReadsStale,
  refreshTabReads,
  TabReadVersionContext,
  useRequestedTabReadVersion,
} from '@/lib/kept-reads';
import { useKeyboardScroll } from '@/lib/keyboard-scroll';
import { prefetchMap } from '@/lib/map';
import { afterFirstContent, noteScreen } from '@/lib/page-speed';
import { TrialAnalyticsMount, TrialRecordingRow } from '@/lib/posthog/mount';
import { FollowNotification } from '@/lib/push/follow-notification';
import { OpenedNotification } from '@/lib/push/opened-notification';
import { openedWithRef, takeRef } from '@/lib/share-refs';
import { isNative } from '@/lib/standalone';
import { countVisit } from '@/lib/web-analytics';
import { whenIdle } from '@/lib/when-idle';
import HomePage from '@/routes/home/page';
import NotFoundPage from '@/routes/not-found/page';

const AppIntro = lazy(() =>
  import('@/components/app-intro').then((m) => ({ default: m.AppIntro })),
);
const InstallNudge = lazy(() =>
  import('@/components/install-nudge').then((m) => ({ default: m.InstallNudge })),
);
const DevLoginPage = lazy(() => import('@/routes/dev-login/page'));

function MaybeAppIntro() {
  const account = useAccount();
  const { pathname, search } = useLocation();
  const [loaded, setLoaded] = useState(false);
  const due =
    loaded ||
    new URLSearchParams(search).get('intro') === '1' ||
    (account.status === 'member' &&
      account.userId !== null &&
      tabTipsDue(account.userId, pathname));
  useEffect(() => {
    if (due && !loaded) setLoaded(true);
  }, [due, loaded]);
  if (!due) return null;
  return (
    <Suspense fallback={null}>
      <AppIntro />
    </Suspense>
  );
}

/*
 * Every screen but the doors is fetched when it is first opened, not with the
 * first page (2026-10-14: one 1.16MB script held all of them, Admin and the
 * event editor included). Home stays in the first script.
 * Direct visits to public pages keep their prerendered HTML (main.tsx).
 * The other tabs are fetched once the first screen is up (prefetchTabs).
 */
const loadOrganizationManagement = () => import('@/routes/admin/organization-management-page');
const loadAdmin = () => import('@/routes/admin/page');
const loadAppSignIn = () => import('@/routes/app-sign-in/page');
const loadAuthConfirm = () => import('@/routes/auth-confirm/page');
const loadAuthNotMe = () => import('@/routes/auth-not-me/page');
const loadAuthProveEmail = () => import('@/routes/auth-prove-email/page');
const loadGroupMembers = () => import('@/routes/chat/group-members');
const loadNewGroup = () => import('@/routes/chat/new-group');
const loadNewMessage = () => import('@/routes/chat/new-message');
const loadNewRoom = () => import('@/routes/chat/new-room');
const loadNewTopic = () => import('@/routes/chat/new-topic');
const loadRoom = () => import('@/routes/chat/room-page');
const loadShare = () => import('@/routes/chat/share-page');
const loadThread = () => import('@/routes/chat/thread-page');
const loadTopic = () => import('@/routes/chat/topic-page');
const loadEventDetail = () => import('@/routes/events/event-detail');
const loadEventForm = () => import('@/routes/events/event-form');
const loadOrganizationDetail = () => import('@/routes/events/organization-detail');
const loadOrganizationEdit = () => import('@/routes/events/organization-edit-page');
const loadHomeNew = () => import('@/routes/home/new');
const loadPublicEvent = () => import('@/routes/public-event/page');
const loadStopEmails = () => import('@/routes/stop-emails/page');
const loadTextLink = () => import('@/routes/text-link/page');
const loadRegisterForEvent = () => import('@/routes/public-event/register');
const loadGuestList = () => import('@/routes/events/guest-list');
const loadSeriesDates = () => import('@/routes/events/series-dates');
const loadCheckIn = () => import('@/routes/events/check-in-page');
const loadReview = () => import('@/routes/reviews/review-page');
const loadCheckIns = () => import('@/routes/events/check-ins-page');
const loadHeldInvites = () => import('@/routes/events/held-invites');
const loadIntroduction = () => import('@/routes/introductions/page');
const loadAnonymous = () => import('@/routes/chat/anonymous-page');
const loadStrike = () => import('@/routes/strikes/strike-page');
const loadInvites = () => import('@/routes/invites/page');
const loadQrCode = () => import('@/routes/me/qr-page');
const loadStats = () => import('@/routes/stats/page');
const loadWheeliePoints = () => import('@/routes/wheelies/page');
const loadLeaderboard = () => import('@/routes/wheelies/leaderboard-page');
const loadLeaderboards = () => import('@/routes/wheelies/leaderboards-page');
const loadJourney = () => import('@/routes/wheelies/journey-page');
const loadNotifications = () => import('@/routes/notifications/page');
const loadMemberDetail = () => import('@/routes/peers/member-detail');
const loadAbout = () => import('@/routes/about/page');
const loadAboutProfile = () => import('@/routes/about/profile');
const loadProfileAnswers = () => import('@/routes/profile/answers');
const loadProfileDetails = () => import('@/routes/profile/details');
const loadProfileSurvey = () => import('@/routes/profile/page');
const loadProfileNext = () => import('@/routes/profile/next');
const loadRequestInvite = () => import('@/routes/request-invite/page');
const loadResetPassword = () => import('@/routes/reset-password/page');

const OrganizationManagementPage = lazy(loadOrganizationManagement);
const AdminPage = lazy(loadAdmin);
const AppSignInPage = lazy(loadAppSignIn);
const AuthConfirmPage = lazy(loadAuthConfirm);
const AuthNotMePage = lazy(loadAuthNotMe);
const AuthProveEmailPage = lazy(loadAuthProveEmail);
const GroupMembersPage = lazy(loadGroupMembers);
const NewGroupPage = lazy(loadNewGroup);
const NewMessagePage = lazy(loadNewMessage);
const NewRoomPage = lazy(loadNewRoom);
const NewTopicPage = lazy(loadNewTopic);
const RoomPage = lazy(loadRoom);
const SharePage = lazy(loadShare);
const ThreadPage = lazy(loadThread);
const TopicPage = lazy(loadTopic);
const EventDetailPage = lazy(loadEventDetail);
const EventFormPage = lazy(loadEventForm);
const OrganizationDetailPage = lazy(loadOrganizationDetail);
const OrganizationEditPage = lazy(loadOrganizationEdit);
const HomeNewPage = lazy(loadHomeNew);
const PublicEventPage = lazy(loadPublicEvent);
const StopEmailsPage = lazy(loadStopEmails);
const TextLinkPage = lazy(loadTextLink);
const RegisterForEventPage = lazy(loadRegisterForEvent);
const GuestListPage = lazy(loadGuestList);
const SeriesDatesPage = lazy(loadSeriesDates);
const CheckInPage = lazy(loadCheckIn);
const ReviewPage = lazy(loadReview);
const CheckInsPage = lazy(loadCheckIns);
const HeldInvitesPage = lazy(loadHeldInvites);
const IntroductionPage = lazy(loadIntroduction);
const AnonymousPage = lazy(loadAnonymous);
const StrikePage = lazy(loadStrike);
const InvitesPage = lazy(loadInvites);
const QrCodePage = lazy(loadQrCode);
const StatsPage = lazy(loadStats);
const WheeliePointsPage = lazy(loadWheeliePoints);
const LeaderboardPage = lazy(loadLeaderboard);
const LeaderboardsPage = lazy(loadLeaderboards);
const JourneyPage = lazy(loadJourney);
const NotificationsPage = lazy(loadNotifications);
const MemberDetailPage = lazy(loadMemberDetail);
const AboutPage = lazy(loadAbout);
const AboutProfilePage = lazy(loadAboutProfile);
const ProfileAnswersPage = lazy(loadProfileAnswers);
const ProfileDetailsPage = lazy(loadProfileDetails);
const ProfileSurveyPage = lazy(loadProfileSurvey);
const ProfileNextPage = lazy(loadProfileNext);
const RequestInvitePage = lazy(loadRequestInvite);
const ResetPasswordPage = lazy(loadResetPassword);
const EquipmentCategoryPage = lazy(() => import('@/routes/wiki/category-page'));
const EquipmentEditPage = lazy(() => import('@/routes/wiki/edit-page'));
const EquipmentGroupPage = lazy(() => import('@/routes/wiki/group-page'));
const EquipmentSuggestionsPage = lazy(() => import('@/routes/wiki/suggestions-page'));
const EquipmentHistoryPage = lazy(() => import('@/routes/wiki/history-page'));
const EquipmentMakerEditPage = lazy(() => import('@/routes/wiki/maker-edit-page'));
const EquipmentMakerPage = lazy(() => import('@/routes/wiki/maker-page'));
const EquipmentMakersPage = lazy(() => import('@/routes/wiki/makers-page'));
const EquipmentProductPage = lazy(() => import('@/routes/wiki/product-page'));

function publicPage(load: () => Promise<{ default: ComponentType }>) {
  let ready: ComponentType | undefined;
  async function prepare() {
    const module = await load();
    ready = module.default;
    return module;
  }
  const LazyPage = lazy(prepare);
  function Page() {
    const [Content] = useState(() => ready ?? LazyPage);
    return <Content />;
  }
  return { Page, prepare };
}

const publicPages = {
  '/join': publicPage(() => import('@/routes/onboarding/page')),
  '/privacy': publicPage(() => import('@/routes/legal/privacy')),
  '/terms': publicPage(() => import('@/routes/legal/terms')),
  '/delete-account': publicPage(() => import('@/routes/legal/delete-account')),
  '/child-safety': publicPage(() => import('@/routes/legal/child-safety')),
  '/text-messages': publicPage(() => import('@/routes/legal/text-messages')),
} as const;

const OnboardingPage = publicPages['/join'].Page;
const PrivacyPage = publicPages['/privacy'].Page;
const TermsPage = publicPages['/terms'].Page;
const DeleteAccountPage = publicPages['/delete-account'].Page;
const ChildSafetyPage = publicPages['/child-safety'].Page;
const TextMessagesPage = publicPages['/text-messages'].Page;

export function preloadPublicPage(pathname: string): Promise<unknown> | undefined {
  const path = pathname.replace(/\/$/, '').toLowerCase();
  if (!Object.hasOwn(publicPages, path)) return undefined;
  return publicPages[path as keyof typeof publicPages].prepare();
}

// The other four tabs, fetched after the first screen so a first tap on one
// does not wait for its script.
const loadPeers = () => import('@/routes/peers/page');
const loadChat = () => import('@/routes/chat/page');
const loadEvents = () => import('@/routes/events/page');
const loadMe = () => import('@/routes/me/page');
const PeersPage = lazy(loadPeers);
const ChatPage = lazy(loadChat);
const EventsPage = lazy(loadEvents);
const MePage = lazy(loadMe);

/**
 * The script for the screen being opened, asked for as the app starts rather
 * than once the membership check lets the screen render: the two then come
 * over the network together. Uses each route's own loader so Vite builds one
 * chunk per route. Started from main.tsx.
 */
const SCREENS: [RegExp, () => Promise<unknown>][] = [
  [/^\/home\/new\/?$/, loadHomeNew],
  [/^\/peers\/?$/, loadPeers],
  [/^\/peers\/[^/]+\/?$/, loadMemberDetail],
  [/^\/introductions\/[^/]+\/?$/, loadIntroduction],
  [/^\/anonymous\/?$/, loadAnonymous],
  [/^\/strikes\/[^/]+\/[^/]+\/?$/, loadStrike],
  [/^\/chat\/?$/, loadChat],
  [/^\/chat\/new\/?$/, loadNewMessage],
  [/^\/chat\/new-group\/?$/, loadNewGroup],
  [/^\/chat\/rooms\/new\/?$/, loadNewRoom],
  [/^\/chat\/rooms\/[^/]+\/new\/?$/, loadNewTopic],
  [/^\/chat\/rooms\/[^/]+\/topics\/[^/]+\/?$/, loadTopic],
  [/^\/chat\/rooms\/[^/]+\/?$/, loadRoom],
  [/^\/chat\/t\/[^/]+\/members\/?$/, loadGroupMembers],
  [/^\/chat\/t\/[^/]+\/?$/, loadThread],
  [/^\/share\/?$/, loadShare],
  [/^\/events\/?$/, loadEvents],
  [/^\/events\/new\/?$/, loadEventForm],
  [/^\/events\/invites\/?$/, loadHeldInvites],
  [/^\/events\/organizations\/[^/]+\/review\/?$/, loadReview],
  [/^\/events\/organizations\/[^/]+\/edit\/?$/, loadOrganizationEdit],
  [/^\/events\/organizations\/[^/]+\/?$/, loadOrganizationDetail],
  [/^\/events\/[^/]+\/edit\/?$/, loadEventForm],
  [/^\/events\/[^/]+\/guests\/?$/, loadGuestList],
  [/^\/events\/[^/]+\/dates\/?$/, loadSeriesDates],
  [/^\/events\/[^/]+\/check-in\/?$/, loadCheckIn],
  [/^\/events\/[^/]+\/check-ins\/?$/, loadCheckIns],
  [/^\/events\/[^/]+\/review\/?$/, loadReview],
  [/^\/events\/[^/]+\/?$/, loadEventDetail],
  [/^\/me\/?$/, loadMe],
  [/^\/me\/qr\/?$/, loadQrCode],
  [/^\/me\/journey\/?$/, loadJourney],
  [/^\/notifications\/?$/, loadNotifications],
  [/^\/invites\/?$/, loadInvites],
  [/^\/stats\/?$/, loadStats],
  [/^\/partner\/?$/, loadStats],
  [/^\/wheelie-points\/?$/, loadWheeliePoints],
  [/^\/wheelie-points\/leaderboard\/?$/, loadLeaderboard],
  [/^\/wheelie-points\/leaderboards\/?$/, loadLeaderboards],
  [/^\/organizations\/manage\/?$/, loadOrganizationManagement],
  [/^\/admin\/?$/, loadAdmin],
  [/^\/profile\/?$/, loadProfileSurvey],
  [/^\/profile\/next\/?$/, loadProfileNext],
  [/^\/profile\/answers\/?$/, loadProfileAnswers],
  [/^\/profile\/details\/?$/, loadProfileDetails],
  [/^\/e\/[^/]+\/register\/?$/, loadRegisterForEvent],
  [/^\/e\/[^/]+\/?$/, loadPublicEvent],
  [/^\/stop\/[^/]+\/?$/, loadStopEmails],
  [/^\/about\/?$/, loadAbout],
  [/^\/about\/[^/]+\/?$/, loadAboutProfile],
  [/^\/request-invite\/?$/, loadRequestInvite],
  [/^\/reset-password\/?$/, loadResetPassword],
  [/^\/auth\/confirm\.html\/?$/, loadAuthConfirm],
  [/^\/auth\/not-me\.html\/?$/, loadAuthNotMe],
  [/^\/auth\/prove-email\.html\/?$/, loadAuthProveEmail],
  [/^\/app-sign-in\/?$/, loadAppSignIn],
];

export function preloadScreen(pathname: string): void {
  const load = SCREENS.find(([pattern]) => pattern.test(pathname))?.[1];
  if (load) void load().catch(() => undefined);
}

/**
 * Once the first screen shows its content, then when idle (the owner,
 * 2026-11-21): fetched while Home's feed was still coming, the other tabs'
 * scripts were started up just as the feed was drawn, on a slow phone a third
 * of a second of it.
 */
function prefetchTabs(): () => void {
  let cancel: (() => void) | null = null;
  let stopped = false;
  void afterFirstContent().then(() => {
    if (stopped) return;
    cancel = whenIdle(() => {
      void Promise.allSettled([loadPeers(), loadChat(), loadEvents(), loadMe()]);
    });
  });
  return () => {
    stopped = true;
    cancel?.();
  };
}

/**
 * A member's screens: the shell and the profile pages with its tab bar. The
 * tabs' scripts come once one of them is up, so the first tab tapped on Your
 * answers does not wait for its script either.
 */
function MemberScreens() {
  useEffect(prefetchTabs, []);
  return <Outlet />;
}

const TABS = [
  ['/home', HomePage],
  ['/peers', PeersPage],
  ['/chat', ChatPage],
  ['/events', EventsPage],
  ['/me', MePage],
] as const;

function KeptTab({
  path,
  visible,
  Screen,
}: {
  path: string;
  visible: boolean;
  Screen: ComponentType;
}) {
  const version = useRequestedTabReadVersion(path);
  return (
    <Activity mode={visible ? 'visible' : 'hidden'}>
      <TabReadVersionContext.Provider value={version}>
        <Screen />
      </TabReadVersionContext.Provider>
    </Activity>
  );
}

/**
 * The five tabs stay mounted once opened, hidden while another screen shows
 * (2026-10-22: each switch read everything again behind placeholders). A
 * hidden tab keeps its data, scroll and choices; its effects stop, and run
 * again when it shows, so its reads refresh behind what is already drawn.
 */
export function KeptTabs() {
  const { pathname } = useLocation();
  const current = TABS.find(([path]) => pathname === path || pathname === `${path}/`)?.[0];
  const [opened, setOpened] = useState<readonly string[]>(current ? [current] : []);
  if (current && !opened.includes(current)) setOpened([...opened, current]);
  // Another screen may change what a tab shows: its next show reads again.
  // Only once a tab has been opened: on a cold open directly to a detail
  // screen no tab exists yet, and marking reads stale here discards the
  // early-start own-row seed before the detail screen can reuse it.
  const hasOpenedTab = opened.length > 0;
  useEffect(() => {
    const reconnect = () => {
      if (document.visibilityState !== 'visible') return;
      keptReadsStale();
      if (current) refreshTabReads(current);
    };
    window.addEventListener('online', reconnect);
    return () => {
      window.removeEventListener('online', reconnect);
    };
  }, [current]);
  useEffect(() => {
    if (!current && hasOpenedTab) keptReadsStale();
  }, [current, hasOpenedTab]);
  return TABS.filter(([path]) => opened.includes(path) || path === current).map(
    ([path, Screen]) => (
      // No Suspense of its own: a tab's first script then arrives inside the
      // route change's transition, with the last screen still up.
      <KeptTab key={path} path={path} visible={path === current} Screen={Screen} />
    ),
  );
}

/**
 * The signed-in shell: one scrolling surface above a fixed five-tab bar.
 *
 * Onboarding and the profile survey will render outside this shell — they have
 * their own footers and no tab bar — so they are siblings of the shell route
 * rather than children of it.
 */
function AppShell() {
  const { pathname } = useLocation();
  const offersMap = /^\/(peers|events)\/?$/.test(pathname);
  useEffect(() => {
    if (offersMap) return whenIdle(prefetchMap);
  }, [offersMap]);

  // The phone's layout below `md`, filling the screen: a small tablet held
  // upright (a Galaxy Tab A7 Lite is about 600px) had a 480px column with
  // empty strips either side (the owner, 2026-12-06). Every phone is
  // narrower than 450, so phones are unchanged. Widened beyond `md` rather
  // than left as a ribbon on a big screen — the deck grids into the extra
  // width.
  //
  // The switch is `md` (704px, src/index.css: an iPad mini held upright is
  // 744, 2026-11-07) and not `lg`. At `lg` every window from 480 to
  // 1023 got the ribbon: a browser that is not maximised, a laptop, or half a
  // screen showed a 480px column with ~260px of dead margin either side and the
  // tabs at the bottom, which reads as the app failing to fit rather than as a
  // phone layout. Reported as a Firefox bug; it was neither Firefox nor a bug,
  // it was this number, and both engines measured identically.
  return (
    <div className="app-shell relative mx-auto flex h-dvh w-full flex-col overflow-clip bg-canvas md:max-w-[1180px]">
      <DisplaySheetProvider>
        <ShellContent />
      </DisplaySheetProvider>
    </div>
  );
}

function ShellContent() {
  const openDisplay = useOpenDisplaySheet();
  return (
    <BackLineProvider>
      {/* First in the DOM, painted last on a phone and first on a desktop —
          see the ordering note in app-nav.tsx. */}
      {/* The first thing a keyboard reaches: a way past the five tabs to the
          screen. Off-screen until focused, then a navy pill at the top. */}
      <a
        href="#main"
        // Off the top of the shell until focused, then slid in (past the
        // status bar in the store app, index.css). Not sr-only:
        // `not-sr-only` on focus makes it static and it became a strip that
        // pushed the screen down.
        className="-translate-y-[calc(150%_+_env(safe-area-inset-top))] absolute top-2 left-2 z-50 rounded-full bg-action px-4 py-2 font-bold text-[0.875rem] text-white focus:translate-y-0"
      >
        Skip to content
      </a>
      {/* The second thing: Display, from every screen, not only Me, which has
          the button in its header. */}
      <button
        type="button"
        onClick={openDisplay}
        className="-translate-y-[calc(150%_+_env(safe-area-inset-top))] absolute top-2 left-2 z-50 rounded-full bg-action px-4 py-2 font-bold text-[0.875rem] text-white focus:translate-y-0"
      >
        Display settings
      </button>
      <AppNav />
      {/* A pressed notification clears itself (opened-notification.tsx). */}
      <OpenedNotification />
      {/* A new member's tips, on each tab the first time it opens (src/lib/app-intro.ts). */}
      <MaybeAppIntro />
      {/* The one main landmark, so a screen reader can jump past the nav to
          the screen ("main" in the rotor). A flex column the size of the slot
          the routes already filled, so nothing about the layout moves.
          Focusable so the skip link and a route change have somewhere to land. */}
      <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        {/* While a screen's script arrives the tab bar stays and the slot is
            empty; a route change keeps the old screen up meanwhile, since
            React Router changes routes in a transition. */}
        <Suspense fallback={<div className="flex-1" />}>
          <KeptTabs />
          <Routes>
            {/* The five tabs are drawn by KeptTabs, above. */}
            <Route path="/home" element={null} />
            <Route path="/home/new" element={<HomeNewPage />} />
            <Route path="/peers" element={null} />
            <Route path="/peers/:id" element={<MemberDetailPage />} />
            <Route path="/introductions/:id" element={<IntroductionPage />} />
            {/* What Anonymous is, from an anonymous name or face (20261120110000). */}
            <Route path="/anonymous" element={<AnonymousPage />} />
            {/* A strike or flag, and the conversation about it (20261120120000). */}
            <Route path="/strikes/:kind/:id" element={<StrikePage />} />
            <Route path="/chat" element={null} />
            {/* A room's slug is in the URL — /chat/rooms/bowel — which is why
            chat_rooms.id is a slug and not a uuid. /new sits above :roomId for
            a reader's sake; React Router ranks a static segment above a dynamic
            one either way, and no room can be called "new" — the seeded twelve
            are fixed and a member room's id always carries a four-character
            suffix. */}
            <Route path="/chat/rooms/new" element={<NewRoomPage />} />
            <Route path="/chat/rooms/:roomId" element={<RoomPage />} />
            <Route path="/chat/rooms/:roomId/new" element={<NewTopicPage />} />
            <Route path="/chat/rooms/:roomId/topics/:topicId" element={<TopicPage />} />
            {/* /chat/t/:threadId and not /chat/threads/:id — a conversation's URL
            is pasted and typed far more than a room's, and the thread id is a
            uuid that is long enough on its own. */}
            <Route path="/chat/t/:threadId" element={<ThreadPage />} />
            {/* Who is in a group, adding to it and leaving it. A screen rather
            than a panel on the conversation: all three are things somebody
            does once, and none of them belongs beside a composer. */}
            <Route path="/chat/t/:threadId/members" element={<GroupMembersPage />} />
            {/* The equipment wiki, from the Wiki pill on Chat (2026-12-01).
            Under /chat so Chat stays lit and back goes there. /new and /c/ sit
            above :id; a product id is always EQ-<number>. */}
            <Route path="/chat/wiki/new" element={<EquipmentEditPage />} />
            <Route path="/chat/wiki/suggestions" element={<EquipmentSuggestionsPage />} />
            <Route path="/chat/wiki/g/:group" element={<EquipmentGroupPage />} />
            <Route path="/chat/wiki/c/:categoryId" element={<EquipmentCategoryPage />} />
            <Route path="/chat/wiki/makers" element={<EquipmentMakersPage />} />
            <Route path="/chat/wiki/m/:slug" element={<EquipmentMakerPage />} />
            <Route path="/chat/wiki/m/:slug/edit" element={<EquipmentMakerEditPage />} />
            <Route path="/chat/wiki/:id" element={<EquipmentProductPage />} />
            <Route path="/chat/wiki/:id/edit" element={<EquipmentEditPage />} />
            <Route path="/chat/wiki/:id/history" element={<EquipmentHistoryPage />} />
            <Route path="/chat/new-group" element={<NewGroupPage />} />
            {/* A conversation with one person, from Chat rather than only from
            their profile (2026-10-10). */}
            <Route path="/chat/new" element={<NewMessagePage />} />
            {/* What another app shared to the club, kept by the service worker
            (manifest share_target; Android). */}
            <Route path="/share" element={<SharePage />} />
            <Route path="/events" element={null} />
            {/* Adding and changing an event by hand: administrators, and members
            who speak for an organization. The page sends anybody else back to
            Events. No event id can be "new": they are uuids. */}
            <Route path="/events/new" element={<EventFormPage />} />
            <Route path="/events/invites" element={<HeldInvitesPage />} />
            <Route path="/events/:id" element={<EventDetailPage />} />
            <Route path="/events/:id/edit" element={<EventFormPage />} />
            <Route path="/events/:id/guests" element={<GuestListPage />} />
            <Route path="/events/:id/dates" element={<SeriesDatesPage />} />
            <Route path="/events/:id/check-in" element={<CheckInPage />} />
            <Route path="/events/:id/review" element={<ReviewPage kind="event" />} />
            <Route
              path="/events/organizations/:id/review"
              element={<ReviewPage kind="organization" />}
            />
            <Route path="/events/:id/check-ins" element={<CheckInsPage />} />
            <Route path="/events/organizations/:id" element={<OrganizationDetailPage />} />
            <Route path="/events/organizations/:id/edit" element={<OrganizationEditPage />} />
            <Route path="/me" element={null} />
            {/* Administrators, org admins and professionals; the page sends
            anybody else to Me. */}
            <Route path="/me/qr" element={<QrCodePage />} />
            <Route path="/me/journey" element={<JourneyPage />} />
            {/* Unlisted in the tab bar: the bell on Home (phone) and at the end
            of the top bar (desktop) lead here. */}
            <Route path="/notifications" element={<NotificationsPage />} />
            {/* Unlisted in the tab bar; the page redirects a non-mentor away.
            Reached from the Invites card on Me, which is where a member goes
            to find out what their membership lets them do. */}
            <Route path="/invites" element={<InvitesPage />} />
            {/* Org admins and professionals (20261031110000); reached from Me. */}
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/wheelie-points" element={<WheeliePointsPage />} />
            <Route path="/wheelie-points/leaderboard" element={<LeaderboardPage />} />
            <Route path="/wheelie-points/leaderboards" element={<LeaderboardsPage />} />
            {/* The page's old address, in notifications already sent. */}
            <Route path="/partner" element={<Navigate to="/stats" replace />} />
            {/* Unlisted in the tab bar; the page redirects a non-admin away. */}
            <Route path="/organizations/manage" element={<OrganizationManagementPage />} />
            <Route path="/admin" element={<AdminPage />} />
            {/* Last, and inside the shell on purpose: an unknown path used to match
            the outer `/*`, reach this switch, match nothing, and leave the tab
            bar sitting over an empty page. */}
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </main>
      <TrialRecordingRow />
      {/* After the screen and before the tab bar on a phone (the nav is
          ordered last there): it pushes the screen up rather than covering
          it. Phones' browsers only; see install-nudge.tsx. */}
      {!isNative() && isHandheld(currentInstallPlatform()) ? (
        <Suspense fallback={null}>
          <InstallNudge />
        </Suspense>
      ) : null}
      {/* The store app's: a newer version is in the App Store. */}
      <UpdateNudge />
      {/* An administrator's request times, when they turned them on in Me. */}
      <DebugPanel />
      {MapViewer && !isNative() && <MapRequest />}
    </BackLineProvider>
  );
}

const MapViewer =
  import.meta.env.VITE_POSTHOG_TRIAL === '1' && import.meta.env.VITE_LIVE_ANALYTICS !== '1'
    ? lazy(() => import('@/routes/admin/trial-analytics-viewer'))
    : null;

function MapAccess() {
  const account = useAccount();
  if (!MapViewer || account.status !== 'member' || !account.isAdmin) return null;
  return (
    <Suspense fallback={null}>
      <MapViewer key={account.userId} />
    </Suspense>
  );
}

function MapRequest() {
  const enabled = useHeatmapMode();
  const { search, pathname, state } = useLocation() as {
    search: string;
    pathname: string;
    state: { closeMap?: boolean } | null;
  };
  const requested = new URLSearchParams(search).get('heatmap') === '1';
  // Keep the overlay when opening a card from the Events list.
  const [events, setEvents] = useState(false);
  const detail = /^\/events\/(?:organizations\/)?[a-f0-9-]{36}\/?$/i.test(pathname);
  useEffect(() => {
    if (!detail) setEvents(requested && pathname === '/events');
  }, [detail, pathname, requested]);
  const supported =
    detail || /^\/(home|events|peers|wheelie-points|about|terms|privacy)\/?$/.test(pathname);
  return supported && (enabled || requested || (events && detail && !state?.closeMap)) ? (
    <MapAccess />
  ) : null;
}

export default function App() {
  // An iPhone app too old to use shows only how to update (src/lib/app-update.ts).
  if (useUpdateRequired()) {
    return (
      <AccessibilityProvider>
        <NativeShell />
        <UpdateRequired />
      </AccessibilityProvider>
    );
  }
  return (
    <AccessibilityProvider>
      {/* Above the routes, so a confirmation outlives the screen that sent
          it — see src/lib/announce.tsx. */}
      <AnnounceProvider>
        <InstalledApp />
        <NativeShell />
        <LeaveHomeScreenHandoff />
        <BackTrail />
        <RouteChange />
        <KeyboardScroll />
        <ScreenTimer />
        <CountVisit />
        <ShareRefCapture />
        <FollowNotification />
        <TrialAnalyticsMount>
          <AppRoutes />
        </TrialAnalyticsMount>
        {/* Over every screen, onboarding included: the database has moved on
            from this copy of the app (src/lib/out-of-step.ts). */}
        <OutOfStepNotice />
      </AnnounceProvider>
    </AccessibilityProvider>
  );
}

/**
 * What a page load does on its own and a route change does not: name the
 * page and put the reader at the top of it.
 *
 * Tapping Peers → Chat swaps the screen without a load, so a screen reader
 * was told nothing, the title stayed "The Sci Club" on every screen, and
 * focus stayed on the tab that was pressed. After each change the title
 * becomes the screen's h1 — "Chat · The Sci Club" — and focus moves to the
 * main landmark, from which the next Tab reaches the screen's first control
 * and a screen reader starts reading the heading. Not on the first render:
 * a page load already announces itself, and stealing focus then would take
 * it from the address bar.
 *
 * One place, keyed on the h1 every screen already has, rather than a title
 * prop on eleven pages that would drift from their headings.
 */
export function RouteChange() {
  const { pathname } = useLocation();
  // The path the last run saw. A run that sees the same path is the first
  // screen (or StrictMode's second pass over it), and does not take focus.
  const last = useRef(pathname);
  // Once per screen: the path is what changes, the heading is what is read.
  useEffect(() => {
    // The heading is not there on the first frame of most screens — the
    // account resolves, the read lands, then the h1 draws — so the title is
    // set from whatever the document holds now and again as it changes,
    // until the next screen.
    const name = () => {
      // A kept tab hides with display: none, and its h1 is still there.
      // A heading with a stand-in in it says what to call it: About us blurs a made-up last
      // name, which is not the member's ("Hannah Johnsonhidden").
      const h1 = [...document.querySelectorAll('main h1, h1')].find((h) => !hidden(h));
      const heading = (h1?.getAttribute('data-title') ?? h1?.textContent)?.trim();
      document.title = heading ? `${heading} · The Sci Club` : 'The Sci Club';
      // And what the line on the next screen calls this one (back-trail.ts).
      nameScreen(heading);
    };
    name();
    const observer = new MutationObserver(name);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    const changed = last.current !== pathname;
    last.current = pathname;
    const frame = requestAnimationFrame(() => {
      if (changed) document.querySelector<HTMLElement>('main')?.focus();
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pathname]);
  return null;
}

/** Home, End, Page Up/Down and the arrows scroll the screen (keyboard-scroll.ts). */
function KeyboardScroll() {
  useKeyboardScroll();
  return null;
}

/** Cloudflare's count of visits, by kind of page (web-analytics.ts). */
function CountVisit() {
  const { pathname } = useLocation();
  useEffect(() => {
    countVisit(pathname);
  }, [pathname]);
  return null;
}

/**
 * A share link's ?ref= (share-refs.ts): counted, and taken out of the address,
 * so a link copied from it later is the reader's own and not the sharer's.
 */
function ShareRefCapture() {
  const { search } = useLocation();
  useEffect(() => {
    if (!search) return;
    const taken = takeRef(window.location.href);
    if (!taken) return;
    window.history.replaceState(window.history.state, '', taken.rest);
    void openedWithRef(taken.ref);
  }, [search]);
  return null;
}

/** Where each screen visit starts, for page speed's cards shown (page-speed.ts). */
function ScreenTimer() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    noteScreen(pathname);
  }, [pathname]);
  return null;
}

function hidden(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return true;
  }
  return false;
}

/** Its children are drawn in light whatever the member chose (useForceLight). */
function InLight({ children }: { children: React.ReactNode }) {
  useForceLight();
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-canvas" />}>
      <Routes>
        {/* Home, since 2026-09-30 (HANDOFF.md "What Home is" decision 6). Until then this
          went to Peers, because Home was a placeholder and landing on it
          opened the app on a page whose own copy pointed elsewhere. Home is
          now the club's recent topics, photographs, events and people in one
          list, and it was released one step at a time and seen on the live
          club before it became the door. The manifest's start_url stays "/",
          so an installed app follows this line too. */}
        <Route path="/" element={<Navigate to="/home" replace />} />
        {/* Outside the shell: onboarding has its own footer and no tab bar. */}
        {/* Always light: see useForceLight. */}
        <Route
          path="/join"
          element={
            <InLight>
              <OnboardingPage />
            </InLight>
          }
        />
        {/* Forgot password and change password both land here, from an emailed
          link. Outside the shell, always light, like /join. */}
        <Route
          path="/reset-password"
          element={
            <InLight>
              <ResetPasswordPage />
            </InLight>
          }
        />
        {/* Every emailed link opens here first (src/lib/email-link.ts). The
          dot keeps an old service worker from answering it with an app that
          has no such page (src/sw.ts). */}
        <Route
          path="/auth/confirm.html"
          element={
            <InLight>
              <AuthConfirmPage />
            </InLight>
          }
        />
        {/* "This was not me" in the email that adds or changes an address
          (the owner, 2026-12-08). A dot, as confirm.html has, for the same reason. */}
        <Route
          path="/auth/not-me.html"
          element={
            <InLight>
              <AuthNotMePage />
            </InLight>
          }
        />
        {/* The email that confirms a new member's address: Tap to confirm,
          or This was not me (the owner, 2026-12-08). No session needed. */}
        <Route
          path="/auth/prove-email.html"
          element={
            <InLight>
              <AuthProveEmailPage />
            </InLight>
          }
        />
        {/* Chrome or Safari, opened by the iPhone Home Screen app to sign in
          with Google there (src/lib/google-in-browser.ts). Outside the shell,
          always light, like /join. */}
        <Route
          path="/app-sign-in"
          element={
            <InLight>
              <AppSignInPage />
            </InLight>
          }
        />
        {/* Asking an org admin for an invite, signed out (20261029030000).
          Outside the shell, always light, like /join. */}
        <Route
          path="/request-invite"
          element={
            <InLight>
              <RequestInvitePage />
            </InLight>
          }
        />
        {/* Outside the shell: its own footer, no tab bar. */}
        <Route path="/profile" element={<ProfileSurveyPage />} />
        <Route path="/profile/next" element={<ProfileNextPage />} />
        {/* Development only: signs in the accounts the local seed makes. In a
          build the condition is false, so the route and the page itself are
          dropped from the bundle. See the page's file header. */}
        {import.meta.env.DEV && <Route path="/dev-login" element={<DevLoginPage />} />}
        {/* A public event's page and its registration form, for anybody with
          the link (20261022180000). Outside the shell, always light. */}
        <Route
          path="/e/:id"
          element={
            <InLight>
              <PublicEventPage />
            </InLight>
          }
        />
        {/* A notification text's short link (20261215110000): opens where it goes. */}
        <Route path="/t/:code" element={<TextLinkPage />} />
        {/* A guest's Unsubscribe, for anybody with the link (20261202140000). */}
        <Route
          path="/stop/:id"
          element={
            <InLight>
              <StopEmailsPage />
            </InLight>
          }
        />
        <Route
          path="/e/:id/register"
          element={
            <InLight>
              <RegisterForEventPage />
            </InLight>
          }
        />
        {/* Public, with no account: see src/routes/legal/legal-page.tsx. */}
        <Route
          path="/about"
          element={
            <InLight>
              <AboutPage />
              {MapViewer && !isNative() && <MapRequest />}
            </InLight>
          }
        />
        <Route
          path="/about/:id"
          element={
            <InLight>
              <AboutProfilePage />
            </InLight>
          }
        />
        <Route
          path="/privacy"
          element={
            <>
              <PrivacyPage />
              {MapViewer && !isNative() && <MapRequest />}
            </>
          }
        />
        <Route
          path="/terms"
          element={
            <>
              <TermsPage />
              {MapViewer && !isNative() && <MapRequest />}
            </>
          }
        />
        <Route path="/delete-account" element={<DeleteAccountPage />} />
        <Route path="/child-safety" element={<ChildSafetyPage />} />
        <Route path="/text-messages" element={<TextMessagesPage />} />
        {/* One membership check for the shell and the two profile pages with
            its tab bar: a tab tapped there keeps it, rather than a blank
            screen while a new one reads (Android check, 2026-11-17). */}
        <Route
          element={
            <RequireMember>
              <MemberScreens />
            </RequireMember>
          }
        >
          <Route path="/profile/answers" element={<ProfileAnswersPage />} />
          <Route path="/profile/details" element={<ProfileDetailsPage />} />
          <Route
            path="/*"
            element={
              /* After the first thing a member sends: see AskAfterSending. */
              <AskAfterSending>
                <AppShell />
              </AskAfterSending>
            }
          />
        </Route>
      </Routes>
    </Suspense>
  );
}
