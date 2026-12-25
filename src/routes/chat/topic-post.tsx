import {
  type ComponentProps,
  createContext,
  memo,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
} from 'react';
import type { PostVote } from '@/lib/chat/likes';
import type { ReactionsState } from '@/lib/chat/reactions';
import type { ChatPost } from '@/lib/chat/types';
import { Post } from '@/routes/chat/post';
import { ReactionBar } from '@/routes/chat/reaction-bar';
import { SharePostButton } from '@/routes/chat/share-post-button';

/**
 * A topic's posts, each drawn again only when something it shows changed.
 *
 * A like, a reply arriving or the clock redraws the topic page, and every post
 * used to redraw with it. As on the thread page (thread-rows.tsx), a post takes
 * plain values, which React compares, and reaches the page's handlers only when
 * pressed. What does change on every redraw comes through a context, straight to
 * the small part that shows it: the total, the open reply box, a post's replies.
 */

/** What a post's controls do: the page's newest, looked up when pressed. */
export interface PostActions {
  edit: (postId: string) => void;
  reply: (post: ChatPost) => void;
  remove: (post: ChatPost) => void;
  report: (postId: string) => void;
  flag: (postId: string) => void;
  block: (member: { id: string; name: string }) => void;
  toggle: (postId: string) => void;
  downvote: (postId: string) => void;
  boost: (postId: string, more: boolean) => void;
  openLikes: (postId: string) => void;
}

const Actions = createContext<{ current: PostActions | null }>({ current: null });
const Total = createContext(0);
const Parts = createContext<{ replyBox: ReactNode; replies: ReadonlyMap<string, ReactNode> }>({
  replyBox: null,
  replies: new Map(),
});

export function TopicPosts({
  actions,
  total,
  replyBox,
  replies,
  children,
}: {
  actions: PostActions;
  /** How many answers the topic has: the 11 of "3/11". */
  total: number;
  /** The box under the post being replied to (its `replying`). */
  replyBox: ReactNode;
  /** The posts under each post, by its id. */
  replies: ReadonlyMap<string, ReactNode>;
  children: ReactNode;
}) {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  return (
    <Actions value={latest}>
      <Total value={total}>
        <Parts value={{ replyBox, replies }}>{children}</Parts>
      </Total>
    </Actions>
  );
}

const TotalNow = () => useContext(Total);
const ReplyBoxNow = () => useContext(Parts).replyBox;
const RepliesNow = ({ to }: { to: string }) => useContext(Parts).replies.get(to);

const total = <TotalNow />;
const replyBox = <ReplyBoxNow />;

type Shown = Omit<
  ComponentProps<typeof Post>,
  | 'onEdit'
  | 'onReply'
  | 'onRemove'
  | 'onReport'
  | 'onFlag'
  | 'onBlock'
  | 'share'
  | 'likes'
  | 'reactions'
  | 'composer'
  | 'total'
  | 'children'
>;
type VoteShown = Omit<
  PostVote,
  'likedBy' | 'readerId' | 'onToggle' | 'onDownvote' | 'onBoost' | 'onOpenLikes'
>;

type TopicPostProps = Shown & {
  // None optional: one the page leaves out would not redraw the post.
  [K in keyof VoteShown]-?: PostVote[K];
} & {
  /** Who upvoted, as one string: a new list of the same members is no change. */
  likers: string;
  canBoost: boolean;
  canBlock: boolean;
  /** The reply box is open under this post. */
  replying: boolean;
  readerId: string | null;
  topicTitle: string;
  /** The post's own page; null in a closed room, which has no Share. */
  link: string | null;
  /** This post's slice of the reactions (useReactionSlices). */
  reactionState: ReactionsState;
};

export const TopicPost = memo(function TopicPost({
  likers,
  likeCount,
  likesLoading,
  score,
  myVote,
  boost,
  loading,
  unavailable,
  failure,
  canBoost,
  canBlock,
  replying,
  readerId,
  topicTitle,
  link,
  reactionState,
  ...shown
}: TopicPostProps) {
  const actions = useContext(Actions);
  const { post, author, inHeader } = shown;
  return (
    <Post
      {...shown}
      total={total}
      composer={replying ? replyBox : undefined}
      onEdit={() => actions.current?.edit(post.id)}
      onReply={() => actions.current?.reply(post)}
      onRemove={() => actions.current?.remove(post)}
      onReport={() => actions.current?.report(post.id)}
      onFlag={() => actions.current?.flag(post.id)}
      onBlock={
        canBlock && author
          ? () => actions.current?.block({ id: author.id, name: author.displayName })
          : undefined
      }
      // The opening post's shares the topic itself, from the top, under its
      // title; it is the only Share for the topic (the owner, 2026-10-29).
      share={
        link === null ? null : (
          <SharePostButton
            postId={post.id}
            words={inHeader ? topicTitle : post.body || topicTitle}
            link={link}
            topicId={inHeader ? post.topicId : undefined}
          />
        )
      }
      // Keep Like visible while counts load, without inventing a zero count.
      reactions={
        <ReactionBar
          target={post.id}
          what={post.body || topicTitle}
          state={reactionState}
          readerId={readerId}
        />
      }
      likes={{
        likedBy: likers ? likers.split(',') : [],
        likeCount,
        likesLoading,
        score,
        myVote,
        boost,
        loading,
        unavailable,
        failure,
        readerId,
        onToggle: () => actions.current?.toggle(post.id),
        onDownvote: () => actions.current?.downvote(post.id),
        onBoost: canBoost ? (more) => actions.current?.boost(post.id, more) : undefined,
        onOpenLikes: () => actions.current?.openLikes(post.id),
      }}
    >
      <RepliesNow to={post.id} />
    </Post>
  );
});
