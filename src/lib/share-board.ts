import { describeError } from '@/lib/describe-error';
import type { ShareKind } from '@/lib/share-refs';
import { getSupabase } from '@/lib/supabase';

/**
 * Admin › Invites (the owner, 2026-11-28): a leaderboard of who brings people
 * in, a leaderboard of the buttons that do ("I should say buttons as there
 * are many. We should have a leaderboard of these buttons as well"), and every
 * share link with who joined or came back through it, from admin_share_board
 * (20261128100000).
 */

export interface Person {
  id: string;
  name: string | null;
}

/**
 * A button, as the database names it (20261128100000): invite_email; qr,
 * link, qr_and_link, code; invite:share; post_invite; <kind>:copy and
 * <kind>:share; ask:email.
 */
export type ButtonKey = string;

export interface BoardRow extends Person {
  joined: number;
  cameBack: number;
  /** Presses of Copy link, Share elsewhere and Share the link. */
  shares: number;
  /** Presses of Create email. */
  asks: number;
  /** Invite emails sent. */
  emails: number;
  /** QR codes and invite links made. */
  codes: number;
  joinedBy: Record<ButtonKey, number>;
  cameBackBy: Record<ButtonKey, number>;
}

export interface ButtonRow {
  button: ButtonKey;
  /** Presses; for invite emails, emails sent; for codes, codes made. */
  presses: number;
  people: number;
  /** Links opened; for invite emails, emails opened. */
  opens: number;
  joined: number;
  cameBack: number;
}

export interface CameThrough extends Person {
  came: 'joined' | 'returned';
  at: string;
}

export interface SharedLink {
  id: string;
  kind: ShareKind;
  button: ButtonKey;
  path: string;
  title: string | null;
  by: Person;
  /** For Create email: the member asked. */
  askedMember: Person | null;
  firstTapAt: string | null;
  lastTapAt: string | null;
  presses: number;
  opens: number;
  people: CameThrough[];
}

export interface Board {
  board: BoardRow[];
  buttons: ButtonRow[];
  links: SharedLink[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const KINDS = new Set<string>(['post', 'event', 'room', 'organization', 'invite', 'ask']);

function person(v: unknown): Person | null {
  if (!isRecord(v) || typeof v.id !== 'string') return null;
  return { id: v.id, name: text(v.name) };
}

function counts(v: unknown): Record<ButtonKey, number> {
  const out: Record<ButtonKey, number> = {};
  if (!isRecord(v)) return out;
  for (const [key, value] of Object.entries(v)) out[key] = num(value);
  return out;
}

/** What the database sends, read defensively: anything that does not read is left out. */
export function toBoard(data: unknown): Board {
  const root = isRecord(data) ? data : {};
  return {
    board: (Array.isArray(root.board) ? root.board : []).flatMap((r) => {
      const p = person(r);
      if (!p || !isRecord(r)) return [];
      return [
        {
          ...p,
          joined: num(r.joined),
          cameBack: num(r.cameBack),
          shares: num(r.shares),
          asks: num(r.asks),
          emails: num(r.emails),
          codes: num(r.codes),
          joinedBy: counts(r.joinedBy),
          cameBackBy: counts(r.cameBackBy),
        },
      ];
    }),
    buttons: (Array.isArray(root.buttons) ? root.buttons : []).flatMap((b) => {
      if (!isRecord(b) || typeof b.button !== 'string') return [];
      return [
        {
          button: b.button,
          presses: num(b.presses),
          people: num(b.people),
          opens: num(b.opens),
          joined: num(b.joined),
          cameBack: num(b.cameBack),
        },
      ];
    }),
    links: (Array.isArray(root.links) ? root.links : []).flatMap((l) => {
      if (!isRecord(l) || typeof l.id !== 'string' || !KINDS.has(String(l.kind))) return [];
      return [
        {
          id: l.id,
          kind: l.kind as ShareKind,
          button: text(l.button) ?? '',
          path: text(l.path) ?? '/',
          title: text(l.title),
          by: person(l.by) ?? { id: '', name: null },
          askedMember: person(l.askedMember),
          firstTapAt: text(l.firstTapAt),
          lastTapAt: text(l.lastTapAt),
          presses: num(l.presses),
          opens: num(l.opens),
          people: (Array.isArray(l.people) ? l.people : []).flatMap((p) => {
            const who = person(p);
            if (!who || !isRecord(p) || typeof p.at !== 'string') return [];
            if (p.came !== 'joined' && p.came !== 'returned') return [];
            return [{ ...who, came: p.came, at: p.at }];
          }),
        },
      ];
    }),
  };
}

export async function fetchShareBoard(): Promise<
  { ok: true; board: Board } | { ok: false; error: string }
> {
  const failed = 'Could not load who brings people in.';
  try {
    const { data, error } = (await getSupabase().rpc('admin_share_board', {})) as {
      data: unknown;
      error: Parameters<typeof describeError>[0] | null;
    };
    if (error) return { ok: false, error: describeError(error, failed) };
    return { ok: true, board: toBoard(data) };
  } catch {
    return { ok: false, error: failed };
  }
}
