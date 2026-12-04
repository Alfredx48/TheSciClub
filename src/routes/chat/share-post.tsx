import { Send } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAccount } from '@/lib/account';
import { markdownToPlain } from '@/lib/markdown';
import { excerpt } from '@/routes/chat/reaction-bar';

const loadShareSheet = () => import('@/routes/chat/share-post-sheet');
const SharePostSheet = lazy(() =>
  loadShareSheet().then((module) => ({ default: module.SharePostSheet })),
);

/**
 * Share a post into a conversation (the owner, 2026-10-25): "Add the options
 * to share posts in group chats and DMs."
 *
 * The sheet itself (conversations, member picker, invite links) is lazy-loaded
 * on press so Home and Topic pages don't pull threads, members and QR code
 * modules into the initial bundle.
 */
export function SharePostButton({
  postId,
  words,
  link,
  topicId,
}: {
  postId: string;
  words: string;
  /** The post's own page, for an administrator's link to send outside the club. */
  link?: string;
  /** The topic, when this is its opening post: an administrator can make its link an invite. */
  topicId?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const account = useAccount();
  const what = `“${excerpt(markdownToPlain(words))}”`;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`Share ${what}`}
        onPointerDown={() => void loadShareSheet()}
        onClick={() => {
          setOpen(true);
        }}
        className="relative inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[0.6875rem] text-grey hover:bg-tint"
      >
        <Send aria-hidden="true" className="h-3 w-3" />
        Share
      </button>
      {open
        ? createPortal(
            <Suspense fallback={null}>
              <SharePostSheet
                postId={postId}
                what={what}
                link={link}
                topicId={topicId}
                memberId={account.status === 'member' ? account.userId : null}
                isAdmin={account.status === 'member' && account.isAdmin}
                onClose={() => {
                  setOpen(false);
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </>
  );
}
