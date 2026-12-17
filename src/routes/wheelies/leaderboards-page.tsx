import { useEffect, useState } from 'react';
import { BackLink } from '@/components/back-link';
import { useAccount } from '@/lib/account';
import { useChatAuthors } from '@/lib/chat/authors';
import { describeThrown } from '@/lib/describe-error';
import {
  BOARD_WINDOWS,
  type BoardOrganization,
  type BoardWindow,
  loadBoard,
  loadBoardOrganizations,
  type Placing,
  pointsInWords,
} from '@/lib/wheelies';
import { Placings } from '@/routes/wheelies/leaderboard-page';

/** Everyone in the club, as the board's choice of who. */
const EVERYONE = 'everyone';

/**
 * The Wheelie points leaderboards, for every member (the owner, 2026-12-03):
 * everyone in the club or one of the reader's organizations, over the last 7
 * days, the last 30 days or lifetime. It opens on the last 30 days in the
 * reader's largest organization, or everyone when they have none
 * (public.wheelie_board, 20261203130000). The monthly board and the Hall of
 * Top Wheelies stay for administrators at /wheelie-points/leaderboard.
 * From 300 Wheelie points in all (20261217130000): History links here only then, and the
 * boards list only members with 300 or more.
 */
export default function LeaderboardsPage() {
  const account = useAccount();
  const me = account.status === 'member' ? account.userId : null;
  const [organizations, setOrganizations] = useState<BoardOrganization[] | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [span, setSpan] = useState<BoardWindow>('days30');
  const [found, setFound] = useState<
    | { state: 'loading' }
    | { state: 'failed'; message: string }
    | { state: 'ready'; top: Placing[]; me: { rank: number; points: number } | null }
  >({ state: 'loading' });
  const [round, setRound] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` is Try again, to read it again.
  useEffect(() => {
    if (organizations !== null) return;
    let live = true;
    loadBoardOrganizations().then(
      (list) => {
        if (!live) return;
        setOrganizations(list);
        setWho(list[0]?.id ?? EVERYONE);
      },
      (thrown: unknown) => {
        if (live) setFound({ state: 'failed', message: describeThrown(thrown) });
      },
    );
    return () => {
      live = false;
    };
  }, [organizations, round]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` is Try again, to read it again.
  useEffect(() => {
    if (who === null) return;
    let live = true;
    setFound({ state: 'loading' });
    loadBoard(span, who === EVERYONE ? null : who).then(
      (board) => {
        if (live) setFound({ state: 'ready', ...board });
      },
      (thrown: unknown) => {
        if (live) setFound({ state: 'failed', message: describeThrown(thrown) });
      },
    );
    return () => {
      live = false;
    };
  }, [who, span, round]);

  const authors = useChatAuthors(found.state === 'ready' ? found.top.map((p) => p.memberId) : []);
  const whoName =
    who === EVERYONE
      ? 'the club'
      : (organizations?.find((o) => o.id === who)?.name ?? 'this organization');
  const when =
    span === 'week' ? 'in the last 7 days' : span === 'days30' ? 'in the last 30 days' : 'in all';

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <header className="flex-none border-line border-b bg-paper px-[18px] pt-[18px] pb-3">
        <div className="mx-auto w-full max-w-[560px]">
          <BackLink to="/me/journey" label="History" />
          <h1 className="mt-1 font-display font-extrabold text-[1.5625rem] text-ink tracking-[-0.01em]">
            Leaderboards
          </h1>
          <p className="mt-1 text-[0.875rem] text-ink2 leading-[1.5]">
            Who earned the most Wheelie points, in the whole club or in your organizations.
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[560px] flex-none px-4 pt-4 pb-10">
        {organizations && organizations.length > 0 ? (
          <>
            <label
              htmlFor="board-who"
              className="block font-bold font-head text-[0.875rem] text-ink"
            >
              Leaderboard for
            </label>
            <select
              id="board-who"
              value={who ?? EVERYONE}
              onChange={(event) => {
                setWho(event.target.value);
              }}
              className="mt-1.5 min-h-[48px] w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 py-2.5 text-[1rem] text-ink outline-none focus:border-emphasis"
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              <option value={EVERYONE}>Everyone in the club</option>
            </select>
          </>
        ) : null}

        <fieldset className="mt-3">
          <legend className="sr-only">How far back</legend>
          <div className="grid grid-cols-3 gap-1 rounded-[13px] border border-line bg-paper p-1">
            {BOARD_WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                aria-pressed={span === w.id}
                onClick={() => {
                  setSpan(w.id);
                }}
                className="min-h-[44px] rounded-[10px] px-2 font-semibold text-[0.84375rem] text-ink2 transition-colors hover:bg-tint aria-pressed:bg-emphasis aria-pressed:text-paper"
              >
                {w.label}
              </button>
            ))}
          </div>
        </fieldset>

        {found.state === 'loading' ? (
          <p role="status" className="py-6 text-center text-[0.875rem] text-grey">
            Loading…
          </p>
        ) : found.state === 'failed' ? (
          <div className="mt-4">
            <p role="alert" className="text-[0.875rem] text-destructive leading-[1.5]">
              {found.message}
            </p>
            <button
              type="button"
              onClick={() => {
                setFound({ state: 'loading' });
                setRound((n) => n + 1);
              }}
              className="mt-2 min-h-[44px] font-semibold text-emphasis underline"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            <p className="mt-4 rounded-[14px] border border-line bg-paper px-3.5 py-3 text-[0.875rem] leading-[1.45]">
              {found.me ? (
                <>
                  You’re <span className="font-bold">#{found.me.rank}</span> in {whoName}
                  {span === 'lifetime'
                    ? `, with ${pointsInWords(found.me.points)} Wheelie points in all.`
                    : ` ${when}, with ${pointsInWords(found.me.points)} Wheelie points.`}
                </>
              ) : span === 'lifetime' ? (
                'You haven’t earned Wheelie points yet.'
              ) : (
                `You haven’t earned Wheelie points ${when} yet.`
              )}
            </p>
            {found.top.length === 0 ? (
              <p className="mt-5 text-[0.875rem] text-ink2 leading-[1.5]">
                Nobody here has earned Wheelie points {span === 'lifetime' ? 'yet' : `${when} yet`}.
              </p>
            ) : (
              <div className="mt-4">
                <Placings placings={found.top} authors={authors} me={me} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
