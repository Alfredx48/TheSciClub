/**
 * Where a name goes while it is still being looked up (2026-12-12): a pulsing
 * bar about a name wide, read out as "Name loading". Not "Deleted member",
 * which a slow lookup used to say about people still in the conversation.
 */
export function LoadingName() {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-block h-[0.6875rem] w-24 animate-pulse rounded-full bg-line align-middle"
      />
      <span className="sr-only">Name loading</span>
    </>
  );
}
