import { Search } from 'lucide-react';
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CardsShown } from '@/components/cards-shown';
import { FilterButton } from '@/components/filter-button';
import { LoadingCards } from '@/components/loading-cards';
import { NotificationBell, useWideLayout } from '@/components/notification-bell';
import { CHAT_BUCKET, useAttachmentUrls, useSmallCopies } from '@/lib/chat/attachments';
import { useChatAuthors } from '@/lib/chat/authors';
import { firstClubLink } from '@/lib/chat/club-link-parse';
import { usePostLikes, voteFor } from '@/lib/chat/likes';
import { useReactions } from '@/lib/chat/reactions';
import { useChatRooms } from '@/lib/chat/rooms';
import type { ChatPost } from '@/lib/chat/types';
import { usePostViews } from '@/lib/chat/views';
import { afterPaint, debugMark, debugScreenStart } from '@/lib/debug-log';
import { toHomeTopics, useHomeTopics } from '@/lib/home/topics';
import type { FeedItem, HomeSegment, HomeShow } from '@/lib/home/types';
import { useNearScreen } from '@/lib/near-screen';
import { usePhotoUrls } from '@/lib/photos';
import { useSession } from '@/lib/session';
import { QuickAsk } from '@/routes/chat/quick-ask';
import { ReactionBar } from '@/routes/chat/reaction-bar';
import { SharePostButton } from '@/routes/chat/share-post-button';
import { ComposeCard } from '@/routes/home/compose-card';
import { inSegment } from '@/routes/home/feed';
import { FeedbackCard } from '@/routes/home/feedback-card';
import {
  activeFilterCount,
  chipsFor,
  EMPTY_FEED_FILTERS,
  type FeedFilterContext,
  type FeedFilters,
  matchesFeedFilters,
  openRoomsById,
} from '@/routes/home/filters';
import { PhotoCard } from '@/routes/home/photo-card';
import { SurveyCard } from '@/routes/home/survey-card';
import { type CardLikes, TopicCard } from '@/routes/home/topic-card';
import { useDeferredProfileAsk } from '@/routes/home/use-profile-ask';

const HomeFilterSheet = lazy(() =>
  import('@/routes/home/filter-sheet').then((m) => ({ default: m.HomeFilterSheet })),
);
const HomeSearchReading = lazy(() =>
  import('@/routes/home/home-search').then((m) => ({ default: m.HomeSearchReading })),
);
// Only a build with the analytics trial in it has these. The setting is read here, not
// through src/lib/posthog, or the build keeps their file for everybody.
const TrialCard =
  import.meta.env.VITE_POSTHOG_TRIAL === '1' && import.meta.env.VITE_LIVE_ANALYTICS !== '1'
    ? // Blocked or offline, Home goes on without them.
      lazy(() => import('@/routes/home/trial-cards').catch(() => ({ default: () => null })))
    : null;
const ProfileCard = lazy(() =>
  import('@/routes/home/profile-card').then((m) => ({ default: m.ProfileCard })),
);

/** Drawn first on opening; the rest come a frame later. Enough to fill a tall phone. */
const FIRST_CARDS = 6;

/**
 * Home: recent posts and photographs. Every card leads to something that
 * already exists; reporting, removal and mutes are theirs.
 *
 * - Posts alone (the owner, 2026-11-18): "let's skip loading events and peers
 *   for now in the home feed. Just do posts. We can add those back in later
 *   and people can find them in the peers and events tabs." Home was waiting
 *   for the events' and the members' reads before it drew a post. Their cards,
 *   their reads and the distance filter were here until the commit that says
 *   so; `feed.ts` still mixes the three kinds, and is handed no events and
 *   no people. Search reads them itself, once it is opened.
 * - A capped column, as Events is (`src/routes/events/page.tsx`): distance is effort.
 * - Reads once and does not subscribe: a list that reorders while read loses the reader's place.
 *   Do not add a subscription as a fix for "Home did not update".
 * - The filter (`filters.ts`) narrows the pill's built list, so "2 of 8 match" counts cards on
 *   screen. Component state, as on Events: carries across pills, a visit starts with none.
 */

// The kinds, under Type in the filter; Show there is whose posts (2026-11-18).
const TYPES: [HomeSegment, string][] = [
  ['everything', 'All'],
  ['questions', 'Questions'],
  ['topics', 'Posts'],
  ['photos', 'Photos'],
];
const NO_EVENTS: never[] = [];
const NO_PEOPLE: never[] = [];

/**
 * What the posts ask the club for, by debug mode's names for them: what the
 * list was waiting on when its posts were drawn (lib/debug-log.ts).
 */
const POST_REQUESTS = [
  'rpc:home_first_cards',
  'rpc:home_feed',
  'rpc:home_topics_ranked',
  'rpc:home_topics_shown',
  'table:chat_topics',
  'table:chat_rooms',
];

export default function HomePage() {
  const [searching, setSearching] = useState(false);
  const wide = useWideLayout();
  const session = useSession();
  const memberId = session.status === 'signed-in' ? session.userId : null;

  // In the URL, as on Events and Chat: back returns to the pill, and it can be linked.
  const [searchParams, setSearchParams] = useSearchParams();
  const fromUrl = searchParams.get('segment');
  // An old link to the Events or People kind opens everything: Home has neither now.
  const segment: HomeSegment = TYPES.some(([id]) => id === fromUrl)
    ? (fromUrl as HomeSegment)
    : 'everything';
  const setSegment = useCallback(
    (next: HomeSegment) => {
      // Replace, so five pills are not five presses of back.
      setSearchParams(next === 'everything' ? {} : { segment: next }, { replace: true });
    },
    [setSearchParams],
  );
  // What every card hands to the screen it opens, so that screen's back link
  // says Home and returns to this pill.
  const linkState = useMemo(() => ({ from: 'home', segment }), [segment]);

  const [filters, setFilters] = useState<FeedFilters>(EMPTY_FEED_FILTERS);
  // Whose posts and in what order (the owner, 2026-11-18): read again for each choice.
  const view = useMemo(
    () => ({ show: filters.show, sort: filters.sort }),
    [filters.show, filters.sort],
  );
  const topicRead = useHomeTopics(view);
  // home_feed already carries every room shown on Home's cards; read the full
  // chat_rooms list only when QuickAsk opens or on an older DB without embedded rooms.
  const [needAllRooms, setNeedAllRooms] = useState(false);
  const requestRooms = useCallback(() => {
    setNeedAllRooms(true);
  }, []);
  const loadAllRooms = needAllRooms || (!topicRead.loading && topicRead.rooms === undefined);
  const rooms = useChatRooms(loadAllRooms);
  const [sheetOpen, setSheetOpen] = useState(false);

  const cardRooms =
    loadAllRooms && !rooms.loading && !rooms.error ? rooms.rooms : (topicRead.rooms ?? rooms.rooms);
  const topics = useMemo(
    () => toHomeTopics(topicRead.topics, topicRead.posts, cardRooms),
    [topicRead.topics, topicRead.posts, cardRooms],
  );
  const authors = useChatAuthors(
    topics.flatMap((topic) => [
      topic.authorId,
      ...topic.replies.map((reply) => reply.post.authorId),
    ]),
  );
  // Likes on every topic and photograph: one read for every opening post,
  // whichever pill is showing, so switching pills does not read again.
  // The full feed brings all engagement together. Avoid three competing
  // reads per preview. If it fails, let the retained posts load independently.
  const waitingForCounts = topicRead.previewOnly && !topicRead.error;
  const openingPostIds = useMemo(
    () =>
      waitingForCounts ? [] : topics.flatMap((topic) => (topic.opening ? [topic.opening.id] : [])),
    [topics, waitingForCounts],
  );
  const reactions = useReactions('post', openingPostIds, memberId, {
    live: false,
    initial: topicRead.numbers?.reactions,
  });
  const likes = usePostLikes(openingPostIds, topicRead.numbers?.likes);
  const views = usePostViews(openingPostIds, { initial: topicRead.numbers?.views });

  const ready = !(
    topicRead.loading ||
    (loadAllRooms && topicRead.rooms === undefined && rooms.loading)
  );
  const failure = topicRead.error ?? (loadAllRooms ? rooms.error : null);
  const failures = failure ? [failure] : [];

  const items = useMemo(
    () => inSegment(segment, { topics, events: NO_EVENTS, people: NO_PEOPLE }),
    [segment, topics],
  );
  const filterContext = useMemo<FeedFilterContext>(
    () => ({
      openRooms: openRoomsById(cardRooms),
    }),
    [cardRooms],
  );
  const shown = useMemo(
    () => items.filter((item) => matchesFeedFilters(item, filters, filterContext)),
    [items, filters, filterContext],
  );
  // Two opening posts cannot establish that a filtered feed is empty.
  const settled = ready && !(waitingForCounts && shown.length === 0);
  const filterCount = activeFilterCount(filters) + (segment === 'everything' ? 0 : 1);

  // Paint two posts first. Keep the rest of the first screen ready, then
  // mount the long tail when the reader approaches it. Search uses all rows.
  const [firstScreen, setFirstScreen] = useState(false);
  const [end, nearEnd] = useNearScreen();
  useEffect(() => {
    if (firstScreen || !settled) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        setFirstScreen(true);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [firstScreen, settled]);
  const drawAll = nearEnd || typeof IntersectionObserver === 'undefined';
  const drawn = drawAll ? shown : shown.slice(0, firstScreen ? FIRST_CARDS : 2);

  // Prefetch linked events with the viewer's RSVP in one batch.
  const eventLinkRefs = useMemo(() => {
    if (!settled) return [];
    const refs: string[] = [];
    for (const item of shown) {
      if (item.kind !== 'topic') continue;
      const found = firstClubLink(item.topic.opening?.body);
      if (found?.kind === 'event') refs.push(found.ref);
    }
    return refs;
  }, [settled, shown]);
  useEffect(() => {
    if (eventLinkRefs.length === 0) return;
    void import('@/lib/chat/club-links').then((m) => {
      m.prefetchClubEventLinks(eventLinkRefs, memberId);
    });
  }, [eventLinkRefs, memberId]);

  // Sign avatar, attachment, and link-preview paths for all `shown` posts in
  // the same first commit as the first six cards so the deferred wave two
  // frames later reuses those signed URLs instead of firing a second set of
  // `createSignedUrls` calls per bucket.
  const mediaPaths = useMemo(() => {
    if (!settled)
      return { avatars: [] as string[], chat: [] as string[], previews: [] as string[] };
    const avatars = new Set<string>();
    const chat = new Set<string>();
    const previews = new Set<string>();
    for (const item of shown) {
      if (item.kind !== 'topic' && item.kind !== 'photo') continue;
      const { topic } = item;
      const opening = topic.opening;
      if (topic.authorId && !opening?.organizationAuthorId) {
        const path = authors.get(topic.authorId)?.photoPath;
        if (path) avatars.add(path);
      }
      for (const reply of topic.replies) {
        if (!reply.post.authorId) continue;
        const path = authors.get(reply.post.authorId)?.photoPath;
        if (path) avatars.add(path);
      }
      if (item.kind === 'photo' && opening) {
        for (const path of opening.attachments) {
          if (!path.startsWith('local:')) chat.add(path);
        }
      }
      const addPreview = (preview: ChatPost['linkPreview'] | null | undefined) => {
        if (!preview) return;
        if (preview.imagePath) previews.add(preview.imagePath);
        if (preview.youtubeId && preview.videos) {
          for (const video of preview.videos) {
            if (video.imagePath) previews.add(video.imagePath);
          }
        }
      };
      const isEventTopic = item.kind === 'topic' && firstClubLink(opening?.body)?.kind === 'event';
      if (!isEventTopic) addPreview(opening?.linkPreview);
      for (const reply of topic.replies) addPreview(reply.post.linkPreview);
    }
    return { avatars: [...avatars], chat: [...chat], previews: [...previews] };
  }, [settled, shown, authors]);
  // Signed ahead for the cards; the cards themselves keep the pictures they draw.
  usePhotoUrls(mediaPaths.avatars, 'tiny', { keep: false });
  useSmallCopies(mediaPaths.chat, CHAT_BUCKET, { keep: false });
  useAttachmentUrls(mediaPaths.previews, 'link-previews', { keep: false });

  // Debug mode (the owner, 2026-11-18: "when the user sees the text of the
  // posts", and "what are the constituent parts"): the moment the posts are
  // painted, told apart by whether they are the ones this visit read or the
  // ones a kept tab still had, and what the list had waited for.
  const { pathname } = useLocation();
  const postsDrawn =
    settled && shown.some((item) => item.kind === 'topic' || item.kind === 'photo');
  const needsRoomList = topicRead.rooms === undefined;
  useEffect(() => {
    if (pathname !== '/home' || !postsDrawn) return;
    const reached = debugScreenStart('/home');
    if (reached === null) return;
    const fresh = topicRead.readAt !== null && topicRead.readAt >= reached;
    return afterPaint(() => {
      if (fresh) {
        debugMark(
          '/home',
          'Fresh posts’ text on screen',
          needsRoomList
            ? POST_REQUESTS
            : POST_REQUESTS.filter((name) => name !== 'table:chat_rooms'),
        );
      } else debugMark('/home', 'Earlier posts’ text still on screen');
    });
  }, [pathname, postsDrawn, topicRead.readAt, needsRoomList]);
  const profile = useDeferredProfileAsk(memberId);

  /** A standing opener's likes, drawn as unknown until they are read. */
  function likesFor(opening: ChatPost | null): CardLikes | undefined {
    if (!opening || waitingForCounts) return undefined;
    return voteFor(likes, opening.id, memberId);
  }

  function draw(item: FeedItem, index: number) {
    switch (item.kind) {
      case 'topic':
        return (
          <TopicCard
            topic={item.topic}
            starter={item.topic.authorId ? (authors.get(item.topic.authorId) ?? null) : null}
            repliers={item.topic.replies.map((reply) =>
              reply.post.authorId ? (authors.get(reply.post.authorId) ?? null) : null,
            )}
            linkState={linkState}
            reactions={
              !waitingForCounts && item.topic.opening ? (
                <ReactionBar
                  target={item.topic.opening.id}
                  what={item.topic.title}
                  state={reactions}
                  readerId={memberId}
                  share={
                    <SharePostButton
                      postId={item.topic.opening.id}
                      words={item.topic.title}
                      link={`/chat/rooms/${item.topic.roomId}/topics/${item.topic.id}`}
                      topicId={item.topic.id}
                    />
                  }
                />
              ) : null
            }
            likes={likesFor(item.topic.opening)}
            viewCount={
              waitingForCounts || views.loading
                ? undefined
                : (views.byPost.get(item.topic.opening?.id ?? '') ?? null)
            }
            answerAs={memberId}
          />
        );
      case 'photo':
        return (
          <PhotoCard
            first={index < FIRST_CARDS}
            topic={item.topic}
            author={item.topic.authorId ? (authors.get(item.topic.authorId) ?? null) : null}
            linkState={linkState}
            reactions={
              !waitingForCounts && item.topic.opening ? (
                <ReactionBar
                  target={item.topic.opening.id}
                  what={item.topic.title}
                  state={reactions}
                  readerId={memberId}
                  share={
                    <SharePostButton
                      postId={item.topic.opening.id}
                      words={item.topic.title}
                      link={`/chat/rooms/${item.topic.roomId}/topics/${item.topic.id}`}
                      topicId={item.topic.id}
                    />
                  }
                />
              ) : null
            }
            likes={likesFor(item.topic.opening)}
            viewCount={
              waitingForCounts || views.loading
                ? undefined
                : (views.byPost.get(item.topic.opening?.id ?? '') ?? null)
            }
          />
        );
      // Neither is handed to the feed: see the note at the top.
      case 'event':
      case 'person':
        return null;
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {searching ? (
        <Suspense fallback={null}>
          <HomeSearchReading
            topics={topics}
            memberId={memberId}
            linkState={linkState}
            onClose={() => {
              setSearching(false);
            }}
          />
        </Suspense>
      ) : null}
      {/* All of it for the content (the owner, 2026-11-01): the lit tab says this is
          Home, and what the pills chose is in the filter. */}
      <h1 className="sr-only">Home</h1>
      <header className="flex-none border-line border-b bg-paper px-4 py-2 md:px-6">
        <div className="mx-auto flex w-full max-w-[var(--events-measure)] items-center gap-2">
          <button
            type="button"
            data-trial-control="search"
            onClick={() => {
              setSearching(true);
            }}
            className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-tint px-3.5 text-[0.9375rem] text-grey"
          >
            <Search className="h-[17px] w-[17px] flex-none" strokeWidth={2} aria-hidden="true" />
            Search
          </button>
          <FilterButton
            count={filterCount}
            onClick={() => {
              setSheetOpen(true);
            }}
          />
          {/* Back on Home, right of Filter (the owner, 2026-11-06). A desktop
              has it in the top bar. */}
          {wide !== true ? <NotificationBell variant="round" className="md:hidden" /> : null}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 pt-3.5 pb-[18px] md:px-6">
        <div className="mx-auto w-full max-w-[var(--events-measure)]">
          {/* Before the list loads. Posted from here (the owner, 2026-10-09); Photos keeps
              its picker card. */}
          {segment === 'photos' ? (
            <ComposeCard segment={segment} linkState={linkState} />
          ) : (
            // Ringed by the new member's tips (src/lib/app-intro.ts).
            <div data-intro="home-ask" className="mb-[11px]">
              <QuickAsk
                key={memberId}
                memberId={memberId}
                rooms={cardRooms}
                linkState={linkState}
                onOpen={requestRooms}
              />
            </div>
          )}

          {!settled ? (
            <LoadingCards label="Loading…" height={170} />
          ) : (
            <>
              {/* The feed is on screen with its cards: page speed times it. */}
              <CardsShown />
              {failures.length > 0 ? <Problem sentences={failures} /> : null}
              {shown.length > 0 ? (
                <>
                  <ul>
                    {drawn.map((item, index) => (
                      <Fragment key={item.key}>
                        <li className="mb-[11px]">{draw(item, index)}</li>
                        {/* Below the first card (the owner, 2026-10-28): what
                            members think of the app. */}
                        {index === 0 ? (
                          <FeedbackCard
                            rooms={cardRooms}
                            linkState={linkState}
                            className="mb-[11px]"
                          />
                        ) : null}
                        {/* A question from the administrators, when one is waiting:
                            third, apart from the feedback card under the first. */}
                        {memberId &&
                        !waitingForCounts &&
                        index === Math.min(2, shown.length - 1) ? (
                          <SurveyCard key={memberId} memberId={memberId} className="mb-[11px]" />
                        ) : null}
                        {TrialCard && index === Math.min(1, shown.length - 1) ? (
                          <Suspense fallback={null}>
                            <TrialCard kind="shortcut" />
                          </Suspense>
                        ) : null}
                        {TrialCard && index === Math.min(3, shown.length - 1) ? (
                          <Suspense fallback={null}>
                            <TrialCard kind="survey" />
                          </Suspense>
                        ) : null}
                        {/* Sixth (the owner, 2026-11-01), or last in a shorter feed. */}
                        {!waitingForCounts &&
                        profile.ask &&
                        index === Math.min(4, shown.length - 1) ? (
                          <Suspense fallback={null}>
                            <ProfileCard
                              ask={profile.ask}
                              onNotNow={profile.notNow}
                              className="mb-[11px]"
                            />
                          </Suspense>
                        ) : null}
                      </Fragment>
                    ))}
                  </ul>
                  {firstScreen && drawn.length < shown.length ? (
                    <div ref={end} className="h-px" />
                  ) : null}
                  <SeeMore segment={segment} />
                  {TrialCard ? (
                    <Suspense fallback={null}>
                      <TrialCard kind="top" />
                    </Suspense>
                  ) : null}
                </>
              ) : failures.length > 0 ? null : items.length > 0 ? (
                // The pill has cards and the filter kept none.
                <p className="px-6 py-10 text-center text-[0.875rem] text-grey leading-relaxed">
                  Nothing matches that yet. Try fewer filters.
                </p>
              ) : (
                <EmptyList segment={segment} show={filters.show} />
              )}
            </>
          )}
        </div>
      </div>

      {sheetOpen ? (
        <Suspense fallback={null}>
          <HomeFilterSheet
            chips={chipsFor(items, filters, filterContext)}
            segments={TYPES}
            segment={segment}
            onSegment={setSegment}
            filters={filters}
            matchCount={shown.length}
            total={items.length}
            activeCount={filterCount}
            onChange={setFilters}
            onClear={() => {
              setFilters(EMPTY_FEED_FILTERS);
              setSegment('everything');
            }}
            onClose={() => {
              setSheetOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

/** A failure, said once, above whatever did load. */
function Problem({ sentences }: { sentences: string[] }) {
  return (
    <div
      role="alert"
      className="mb-3 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
    >
      {sentences.map((sentence) => (
        <p key={sentence}>{sentence}</p>
      ))}
    </div>
  );
}

const LINK_CLASS =
  'inline-flex min-h-[2.75rem] items-center font-semibold text-[0.875rem] text-emphasis underline decoration-line underline-offset-2 hover:decoration-emphasis';

/** Where the rest of a single-kind list lives. Everything has no "rest". */
function SeeMore({ segment }: { segment: HomeSegment }) {
  const more: Partial<Record<HomeSegment, [string, string]>> = {
    questions: ['/chat?segment=rooms', 'See the rooms'],
    topics: ['/chat?segment=rooms', 'See the rooms'],
    photos: ['/chat?segment=rooms', 'See the rooms'],
    events: ['/events', 'See the whole calendar'],
    people: ['/peers', 'See everyone in Peers'],
  };
  const link = more[segment];
  if (!link) return null;
  return (
    <p className="text-center">
      <Link to={link[0]} className={LINK_CLASS}>
        {link[1]}
      </Link>
    </p>
  );
}

/** Each empty pill says which emptiness it is, and links to where to go instead. */
function EmptyList({ segment, show }: { segment: HomeSegment; show: HomeShow }) {
  const empty: Record<HomeSegment, [string, [string, string] | null]> = {
    everything: ['Nothing here yet.', null],
    questions: [
      'No questions yet. Ask one above: no question is too basic.',
      ['/chat?segment=rooms', 'See the rooms'],
    ],
    topics: [
      'No posts yet. Rooms open a few at a time, and anybody can start one.',
      ['/chat?segment=rooms', 'See the rooms'],
    ],
    photos: [
      'No photographs yet. A post with a photograph shows up here.',
      ['/chat?segment=rooms', 'See the rooms'],
    ],
    events: [
      'Nothing on the calendar near you in the next 30 days.',
      ['/events', 'See the whole calendar'],
    ],
    people: ['Nobody new to suggest today.', ['/peers', 'See everyone in Peers']],
  };
  // A choice under Show with nothing in it says so in its own words.
  const ofShow: Record<Exclude<HomeShow, 'all'>, [string, [string, string] | null]> = {
    mine: ['You haven’t posted anything here yet.', ['/chat?segment=rooms', 'See the rooms']],
    replied: ['You haven’t replied to anything here yet.', null],
    orgs: [
      'Nothing from your organizations yet.',
      ['/events?segment=orgs', 'See the organizations'],
    ],
  };
  const [sentence, link] = show === 'all' ? empty[segment] : ofShow[show];
  return (
    <div className="px-6 py-10 text-center">
      <p className="text-[0.875rem] text-grey leading-relaxed">{sentence}</p>
      {link ? (
        <p className="mt-2">
          <Link to={link[0]} className={LINK_CLASS}>
            {link[1]}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
