import { MessageSquare } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { type ClubLink, type ClubTopic, useClubTopic, useEventIdOf } from '@/lib/chat/club-links';

// Events' card and RSVP sheet are only needed when a post actually links to an
// event: lazy-loaded so Home's initial bundle carries none of Events' code.
const SharedEventCard = lazy(() => import('@/routes/chat/shared-event-card'));

/**
 * The card under a link to the club's own event or topic (club-links.ts), in
 * place of the card its page would give, which only said "The Sci Club".
 *
 * An event is the card from Events and Home: when, where, who hosts, and
 * RSVP, answered right here (the owner, 2026-11-08). A topic is its room, its
 * title and the start of its first post. Neither draws anything while it is
 * read or if the reader may not see it: the link in the words still opens it.
 */
export function ClubLinkCard({ link }: { link: ClubLink }) {
  return link.kind === 'event' ? (
    <SharedEventLink linkRef={link.ref} />
  ) : (
    <SharedTopicCard topicId={link.topicId} href={link.href} />
  );
}

function SharedEventLink({ linkRef }: { linkRef: string }) {
  const eventId = useEventIdOf(linkRef);
  return eventId ? (
    <Suspense fallback={null}>
      <SharedEventCard eventId={eventId} />
    </Suspense>
  ) : null;
}

function SharedTopicCard({ topicId, href }: { topicId: string; href: string }) {
  const read = useClubTopic(topicId);
  return read.status === 'ready' ? <TopicCardView topic={read.topic} href={href} /> : null;
}

/** The topic card, drawn from what was read. */
export function TopicCardView({ topic, href }: { topic: ClubTopic; href: string }) {
  const replies = `${String(topic.replyCount)} ${topic.replyCount === 1 ? 'reply' : 'replies'}`;
  return (
    <Link
      to={href}
      className="mt-2 block max-w-[420px] rounded-[12px] border border-line bg-paper px-3 py-2.5 text-left no-underline transition-colors hover:bg-tint"
    >
      <span className="flex items-center gap-1.5 font-semibold text-[0.71875rem] text-grey uppercase tracking-[0.06em]">
        <MessageSquare aria-hidden="true" className="h-3 w-3 shrink-0" />
        <span className="truncate">{topic.roomName ?? 'Discussion room'}</span>
      </span>
      <span className="mt-0.5 line-clamp-3 block font-bold font-head text-[0.875rem] text-ink leading-[1.35]">
        {topic.title}
      </span>
      {topic.opening ? (
        <span className="mt-1 line-clamp-2 block text-[0.8125rem] text-ink2 leading-[1.45]">
          {topic.opening}
        </span>
      ) : null}
      <span className="mt-1 block text-[0.75rem] text-grey">{replies}</span>
    </Link>
  );
}
