import { useEffect, useState } from 'react';
import {
  type Board,
  type BoardRow,
  type ButtonKey,
  type ButtonRow,
  fetchShareBoard,
  type SharedLink,
} from '@/lib/share-board';
import { AppLink, linkClass, when } from './invite-log';

/**
 * admin.thesciclub.com › Invites, above the invite log (the owner,
 * 2026-11-28): "track on admin who clicks the create email or share button,
 * which creates a special link, and who ends up coming in through those links?
 * This way we know how effective these are.. also have a leaderboard of who
 * brings in the most people into the club." Who counts: "Anyone who joined or
 * returned to the app." Then: "I should say buttons as there are many. We
 * should have a leaderboard of these buttons as well." From admin_share_board
 * (20261128100000).
 */

/** Each button by the words on it, and where it is. */
const BUTTON: Record<string, { name: string; where: string }> = {
  invite_email: { name: 'Add and send the link', where: 'Invite new members' },
  qr: { name: 'Make the QR code', where: 'Create QR code or invite link, on Me' },
  link: { name: 'Make a link', where: 'Create QR code or invite link, on Me' },
  qr_and_link: { name: 'Make the QR code and Make a link', where: 'the same code made both ways' },
  code: { name: 'QR code or invite link', where: 'made before the club recorded which button' },
  'invite:share': { name: 'Share the link', where: 'on a QR code shown from Me' },
  post_invite: { name: 'Let people join through this link', where: 'an admin sharing a post' },
  'post:copy': { name: 'Copy link', where: 'on a post' },
  'post:share': { name: 'Share elsewhere', where: 'on a post' },
  'event:copy': { name: 'Copy link', where: 'on an event' },
  'event:share': { name: 'Share elsewhere', where: 'on an event' },
  'room:copy': { name: 'Copy link', where: 'on a room' },
  'room:share': { name: 'Share elsewhere', where: 'on a room' },
  'organization:copy': { name: 'Copy link', where: 'on an organization' },
  'organization:share': { name: 'Share elsewhere', where: 'on an organization' },
  'ask:email': { name: 'Create email', where: 'on a member’s page' },
};

const CODES = new Set(['qr', 'link', 'qr_and_link', 'code', 'post_invite']);

function buttonOf(key: ButtonKey): { name: string; where: string } {
  return BUTTON[key] ?? { name: key, where: '' };
}

/** "Copy link (on an event)", for a line of words. */
function buttonWords(key: ButtonKey): string {
  const { name, where } = buttonOf(key);
  return where ? `${name} (${where})` : name;
}

const PAGE = 30;

function plural(n: number, one: string, many = `${one}s`): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

function rate(part: number, whole: number): string {
  return whole > 0 ? ` (${String(Math.round((part / whole) * 100))}%)` : '';
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
      {children}
    </h2>
  );
}

function Intro({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 mb-2 text-[0.75rem] text-grey leading-[1.45]">{children}</p>;
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-paper">{children}</div>
  );
}

function MoreButton({ left, step, onMore }: { left: number; step: number; onMore: () => void }) {
  return (
    <button
      type="button"
      onClick={onMore}
      className="block w-full border-line border-t px-3 py-2.5 font-bold font-head text-[0.8125rem] text-emphasis"
    >
      Show {String(Math.min(step, left))} more
    </button>
  );
}

/** "3 joined · 1 came back", the figure both leaderboards rank by. */
/** Create email asks members back, so nobody joins through it: only came back. */
function Score({
  joined,
  cameBack,
  backOnly = false,
}: {
  joined: number;
  cameBack: number;
  backOnly?: boolean;
}) {
  return (
    <span className="font-bold text-emphasis">
      {backOnly ? '' : `${String(joined)} joined · `}
      {String(cameBack)} came back
    </span>
  );
}

function Rank({ n }: { n: number }) {
  return (
    <span className="w-6 flex-none pt-px text-right font-extrabold font-head text-grey">{n}</span>
  );
}

function breakdown(counts: Record<ButtonKey, number>): string {
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => `${String(n)} by ${buttonWords(key)}`)
    .join(', ');
}

function PersonRow({ row, rank }: { row: BoardRow; rank: number }) {
  const joinedBy = breakdown(row.joinedBy);
  const backBy = breakdown(row.cameBackBy);
  const did = [
    row.emails ? `${plural(row.emails, 'invite email')} sent` : '',
    row.codes
      ? `${plural(row.codes, 'QR code or invite link', 'QR codes or invite links')} made`
      : '',
    row.shares ? `links shared ${plural(row.shares, 'time')}` : '',
    row.asks ? `${plural(row.asks, 'email')} created with Create email` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="flex gap-3 border-line border-b px-3 py-2.5 text-[0.8125rem] leading-[1.45] last:border-b-0">
      <Rank n={rank} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <AppLink to={`/peers/${row.id}`} className={`${linkClass} font-bold text-ink`}>
            {row.name ?? 'A member'}
          </AppLink>
          <Score joined={row.joined} cameBack={row.cameBack} />
        </span>
        {joinedBy ? (
          <span className="block text-[0.75rem] text-ink2">Joined: {joinedBy}</span>
        ) : null}
        {backBy ? (
          <span className="block text-[0.75rem] text-ink2">Came back: {backBy}</span>
        ) : null}
        {did ? <span className="block text-[0.75rem] text-grey">{did}</span> : null}
      </span>
    </li>
  );
}

/** What a button's presses were, and what came of them. */
function buttonFigures(row: ButtonRow): string {
  const by = `by ${plural(row.people, 'person', 'people')}`;
  if (row.button === 'invite_email') {
    return [
      `sent ${plural(row.presses, 'time')} ${by}`,
      `${String(row.opens)} opened${rate(row.opens, row.presses)}`,
      `${String(row.joined)} joined${rate(row.joined, row.presses)}`,
    ].join(' · ');
  }
  if (CODES.has(row.button)) {
    return [
      `made ${plural(row.presses, 'time')} ${by}`,
      row.opens ? `link opened ${plural(row.opens, 'time')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const verb = row.button === 'ask:email' ? 'created' : 'pressed';
  return [`${verb} ${plural(row.presses, 'time')} ${by}`, opened(row.opens)].join(' · ');
}

function ButtonRowItem({ row, rank }: { row: ButtonRow; rank: number }) {
  const { name, where } = buttonOf(row.button);
  return (
    <li className="flex gap-3 border-line border-b px-3 py-2.5 text-[0.8125rem] leading-[1.45] last:border-b-0">
      <Rank n={rank} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span>
            <b className="font-bold text-ink">{name}</b>
            {where ? <span className="text-grey"> · {where}</span> : null}
          </span>
          <Score
            joined={row.joined}
            cameBack={row.cameBack}
            backOnly={row.button === 'ask:email'}
          />
        </span>
        <span className="block text-[0.75rem] text-ink2">{buttonFigures(row)}</span>
      </span>
    </li>
  );
}

const opened = (n: number): string =>
  n ? `link opened ${plural(n, 'time')}` : 'link not opened yet';

function pressedWhen(link: SharedLink): string {
  if (!link.firstTapAt) return '';
  if (link.presses <= 1 || !link.lastTapAt || link.lastTapAt === link.firstTapAt) {
    return ` · on ${when(link.firstTapAt)}`;
  }
  return ` · first on ${when(link.firstTapAt)}, last on ${when(link.lastTapAt)}`;
}

function LinkRow({ link }: { link: SharedLink }) {
  const { name, where } = buttonOf(link.button);
  const what =
    link.kind === 'ask' ? (
      <>
        Create email to{' '}
        {link.askedMember ? (
          <AppLink to={`/peers/${link.askedMember.id}`} className={linkClass}>
            {link.askedMember.name ?? 'a member'}
          </AppLink>
        ) : (
          'a member no longer in the club'
        )}
      </>
    ) : (
      <>
        {name} {where}
        {link.kind === 'invite' ? null : (
          <>
            {': '}
            <AppLink to={link.path} className={linkClass}>
              {link.title ?? link.path}
            </AppLink>
          </>
        )}
      </>
    );
  const press = link.kind === 'ask' ? 'created' : 'pressed';
  return (
    <li className="border-line border-b px-3 py-2.5 text-[0.8125rem] leading-[1.45] last:border-b-0">
      <span className="block font-bold text-ink [overflow-wrap:anywhere]">{what}</span>
      <span className="block text-[0.75rem] text-grey">
        By{' '}
        <AppLink to={`/peers/${link.by.id}`} className={linkClass}>
          {link.by.name ?? 'a member'}
        </AppLink>
        {link.presses > 1 ? ` · ${press} ${plural(link.presses, 'time')}` : ''}
        {pressedWhen(link)} · {opened(link.opens)}
      </span>
      {link.people.length ? (
        <ul className="mt-1 space-y-0.5 text-[0.75rem] text-ink2">
          {link.people.map((p) => (
            <li key={p.id}>
              <AppLink to={`/peers/${p.id}`} className={`${linkClass} text-ink`}>
                {p.name ?? 'A member'}
              </AppLink>{' '}
              {p.came === 'joined' ? 'joined' : 'came back'}
              <span className="text-grey"> · {when(p.at)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="mt-0.5 block text-[0.75rem] text-grey">
          {link.kind === 'ask'
            ? `${link.askedMember?.name ?? 'They'} has not come back through it yet`
            : 'Nobody has joined or come back through it yet'}
        </span>
      )}
    </li>
  );
}

export function ShareBoardSection() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaders, setLeaders] = useState(10);
  const [links, setLinks] = useState(PAGE);

  useEffect(() => {
    void fetchShareBoard().then((result) => {
      if (result.ok) setBoard(result.board);
      else setError(result.error);
    });
  }, []);

  if (error) {
    return (
      <p role="alert" className="mt-4 text-[0.8125rem] text-destructive">
        {error}
      </p>
    );
  }
  if (!board) {
    return (
      <p role="status" className="mt-4 text-[0.8125rem] text-grey">
        Loading who brings people in…
      </p>
    );
  }
  const ranked = board.board.filter(
    (r) => r.joined + r.cameBack + r.shares + r.asks + r.emails + r.codes > 0,
  );
  return (
    <>
      <div className="mt-4">
        <Heading>Who brings people in</Heading>
        <Intro>
          Ranked by the members each person brought in. Joined: a new member who came through their
          invite email, QR code, invite link or share link. Came back: a member away three days or
          more who returned through their share link or Create email. Each new member is counted
          once, for the invite they used.
        </Intro>
      </div>
      <Box>
        {ranked.length === 0 ? (
          <p className="p-3 text-[0.8125rem] text-grey">Nobody yet.</p>
        ) : (
          <>
            <ol>
              {ranked.slice(0, leaders).map((row, i) => (
                <PersonRow key={row.id} row={row} rank={i + 1} />
              ))}
            </ol>
            {ranked.length > leaders ? (
              <MoreButton
                left={ranked.length - leaders}
                step={20}
                onMore={() => {
                  setLeaders((n) => n + 20);
                }}
              />
            ) : null}
          </>
        )}
      </Box>

      <div className="mt-5">
        <Heading>Which buttons bring people in</Heading>
        <Intro>
          Every button that sends a link or an invite, ranked the same way: the members who joined
          or came back through the links or invites it sent. Copy link and Share elsewhere are
          counted separately for posts, events, rooms and organizations.
        </Intro>
      </div>
      <Box>
        {board.buttons.length === 0 ? (
          <p className="p-3 text-[0.8125rem] text-grey">No button has been pressed yet.</p>
        ) : (
          <ol>
            {board.buttons.map((row, i) => (
              <ButtonRowItem key={row.button} row={row} rank={i + 1} />
            ))}
          </ol>
        )}
      </Box>

      <div className="mt-5">
        <Heading>Share links</Heading>
        <Intro>
          Every link a member copied or shared, and every Create email, with the latest activity
          first. Counted from Nov 28, 2026: links shared before then do not say who shared them.
        </Intro>
      </div>
      <Box>
        {board.links.length === 0 ? (
          <p className="p-3 text-[0.8125rem] text-grey">Nothing shared yet.</p>
        ) : (
          <>
            <ul>
              {board.links.slice(0, links).map((link) => (
                <LinkRow key={link.id} link={link} />
              ))}
            </ul>
            {board.links.length > links ? (
              <MoreButton
                left={board.links.length - links}
                step={PAGE}
                onMore={() => {
                  setLinks((n) => n + PAGE);
                }}
              />
            ) : null}
          </>
        )}
      </Box>
    </>
  );
}
