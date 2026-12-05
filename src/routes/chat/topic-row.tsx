import { Link } from 'react-router-dom';
import { FormerMemberAvatar, MemberAvatar } from '@/components/member-avatar';
import { chatTime } from '@/lib/chat/time';
import type { ChatAuthor, ChatTopic } from '@/lib/chat/types';
import { useMinute } from '@/lib/chat/use-minute';
import { PostLikes } from '@/routes/chat/like-button';
import { OrganizationBadge } from '@/routes/events/organization-badge';
import type { CardLikes } from '@/routes/home/topic-card';
import type { Organization } from '@/types/domain';

/**
 * One topic in a room's list, from the mock's `topicRow()`.
 *
 * The faces are the first four people to post, which the database returns with
 * the row — a stack of tiles answers "is this a conversation or one person
 * asking" before any of the words are read, and it is the reason to have a
 * stack rather than a number.
 *
 * Unread is a weight and a dot, not a colour on its own: the whole row is
 * already dark ink on paper, and a member who cannot tell two greys apart
 * should still be able to see which topics are new.
 */
export function TopicRow({
  topic,
  authors,
  organizationId,
  organization,
  likes,
  place,
}: {
  topic: ChatTopic;
  authors: Map<string, ChatAuthor>;
  organizationId?: string | undefined;
  organization?: Organization | undefined;
  likes?: CardLikes | undefined;
  /** Where whoever started it is, in Classifieds (author-places.ts). */
  place?: string | undefined;
}) {
  useMinute();
  const faces = topic.participantIds
    .filter((id) => !organizationId || id !== topic.authorId)
    .slice(0, organizationId ? 3 : 4);

  return (
    <article className="relative mb-2.5 block rounded-[15px] border border-line bg-paper px-3.5 py-[13px]">
      <span className="flex items-start gap-2">
        {topic.unread ? (
          <span
            // Decorative — "New" is in the label below, where a screen reader
            // gets it as words.
            aria-hidden="true"
            className="mt-[6px] h-[9px] w-[9px] flex-none rounded-full bg-destructive-fill"
          />
        ) : null}
        <Link
          to={`/chat/rooms/${topic.roomId}/topics/${topic.id}`}
          className="min-w-0 flex-1 after:absolute after:inset-0 after:content-[''] font-extrabold font-head text-[0.96875rem] text-ink leading-[1.34]"
        >
          {topic.unread ? <span className="sr-only">New. </span> : null}
          {topic.title}
        </Link>
      </span>

      <span className="mt-2.5 flex items-center gap-2.5">
        {/* Decorative. The faces answer "is this a conversation or one person
            asking" at a glance and nothing else; their initials read as a run
            of stray letters in the middle of the row's label. */}
        <span aria-hidden="true" className="flex flex-none">
          {organization ? <OrganizationBadge organization={organization} /> : null}
          {faces.map((id, index) => {
            const author = authors.get(id);
            return (
              <span key={id} className={index > 0 ? '-ml-2' : ''}>
                {author ? (
                  <MemberAvatar
                    id={author.id}
                    displayName={author.displayName}
                    photoPath={author.photoPath}
                    photoAlt={author.photoAlt}
                    className="ring-2 ring-paper"
                  />
                ) : (
                  <FormerMemberAvatar className="ring-2 ring-paper" />
                )}
              </span>
            );
          })}
        </span>

        <span className="flex flex-wrap items-baseline gap-x-1 text-[0.775rem] text-grey">
          {organizationId ? (
            <span className="mr-2 font-semibold text-ink2">
              {organization?.name ?? 'Organization'}
            </span>
          ) : null}
          {topic.replyCount > 0 ? (
            <>
              <b className="font-extrabold font-head text-[0.8375rem] text-emphasis">
                {topic.replyCount.toLocaleString('en-US')}
              </b>
              <i className="mr-[9px] not-italic">{topic.replyCount === 1 ? 'reply' : 'replies'}</i>
            </>
          ) : null}
          <b className="font-extrabold font-head text-[0.8375rem] text-emphasis">
            {topic.viewCount.toLocaleString('en-US')}
          </b>
          <i className="mr-[9px] not-italic">{topic.viewCount === 1 ? 'view' : 'views'}</i>
          {/* When it was posted, and the last reply if there is one, each
              named (the owner, 2026-11-18: "how long ago the question was").
              A bare, bold time read as a third count and did not say which
              of the two it was (screenshot review, 2026-11-18). */}
          <time dateTime={topic.createdAt} className="mr-[9px] whitespace-nowrap">
            posted {chatTime(topic.createdAt)}
          </time>
          {topic.replyCount > 0 ? (
            <time dateTime={topic.lastPostAt} className="whitespace-nowrap">
              last reply {chatTime(topic.lastPostAt)}
            </time>
          ) : null}
          {place ? <i className="ml-[9px] not-italic">{place}</i> : null}
        </span>
      </span>
      {likes ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <PostLikes
            {...likes}
            what={topic.title}
            className="relative min-h-[2.25rem] text-[0.8125rem]"
          />
        </div>
      ) : null}
      {likes?.failure ? (
        <p role="alert" className="relative mt-1 text-[0.78125rem] text-destructive">
          {likes.failure}
        </p>
      ) : null}
    </article>
  );
}
