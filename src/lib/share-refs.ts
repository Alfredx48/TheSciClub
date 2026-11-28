import { useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase';

/**
 * Share links say who shared them (the owner, 2026-11-28: "track on admin
 * who clicks the create email or share button, which creates a special link,
 * and who ends up coming in through those links … also have a leaderboard of
 * who brings in the most people into the club").
 *
 * A member's link to a post, an event, a room, an organization or their
 * invite link, and an administrator's Create email, carries `?ref=`: the same
 * ref each time that member shares that thing with that button (share_link,
 * 20261128100000), so whoever comes in through it is credited to the button
 * too (the owner: "We should have a leaderboard of these buttons as well").
 * The ref lets nobody in and opens nothing. Pressing Copy link, Share
 * elsewhere or Create email is kept (share_link_tapped). Opening a link with
 * one is counted; once the person is a member, it is kept that they joined
 * or came back through it (share_link_opened). Admin › Invites reads it all.
 *
 * Every call here gives up quietly: a link without a ref is still the link.
 */

export type ShareKind = 'post' | 'event' | 'room' | 'organization' | 'invite' | 'ask';
export type ShareHow = 'copy' | 'share' | 'email';

/** What a member is sharing, for its ref. */
export interface SharedThing {
  kind: ShareKind;
  /** The post, event, room, organization or code; the member asked, for Create email. */
  target: string;
  title?: string | null;
}

export const REF_PARAM = 'ref';
const HELD_KEY = 'sciclub.shareRef';
/** A ref kept for somebody joining is let go after this long. */
const HOLD_MS = 30 * 24 * 60 * 60 * 1000;
const REF = /^[0-9a-f]{12}$/;

/** The page a link goes to, as the club keeps it: its path and query, never the host. */
export function pathOf(url: string): string {
  try {
    const parsed = new URL(url, 'https://thesciclub.com');
    return `${parsed.pathname}${parsed.search}`.slice(0, 500);
  } catch {
    return '/';
  }
}

/** The link with its ref, or as it was without one. Keeps a path a path. */
export function withRef(url: string, ref: string | null | undefined): string {
  if (!ref) return url;
  try {
    const relative = url.startsWith('/');
    const parsed = new URL(url, 'https://thesciclub.com');
    parsed.searchParams.set(REF_PARAM, ref);
    return relative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    return url;
  }
}

/** The ref for what the signed-in member shares; null where none can be had. */
export async function fetchShareRef(
  thing: SharedThing,
  url: string,
  how: ShareHow,
): Promise<string | null> {
  try {
    const { data, error } = (await getSupabase().rpc('share_link', {
      p_kind: thing.kind,
      p_target: thing.target,
      p_path: pathOf(url),
      p_title: thing.title ?? null,
      p_how: how,
    })) as { data: unknown; error: unknown };
    return !error && typeof data === 'string' && REF.test(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * The ref, read as the sheet opens, so the link is whole by the time Copy
 * link is pressed (Safari copies only inside the tap). Null until then, and
 * for nothing to share.
 */
export function useShareRef(
  thing: SharedThing | null | undefined,
  url: string,
  how: ShareHow,
): string | null {
  const [ref, setRef] = useState<{ key: string; ref: string | null } | null>(null);
  const key = thing ? `${thing.kind}:${thing.target}:${how}:${url}` : '';
  const title = thing?.title ?? null;
  const kind = thing?.kind;
  const target = thing?.target;
  useEffect(() => {
    if (!kind || !target) return;
    let live = true;
    void fetchShareRef({ kind, target, title }, url, how).then((made) => {
      if (live) setRef({ key, ref: made });
    });
    return () => {
      live = false;
    };
  }, [key, kind, target, title, url, how]);
  return ref?.key === key ? ref.ref : null;
}

/** The button the member's own link belongs to was pressed. */
export function noteShareTap(ref: string | null | undefined): void {
  if (!ref) return;
  void (async () => {
    try {
      await getSupabase().rpc('share_link_tapped', { p_ref: ref });
    } catch {
      // Only a count.
    }
  })();
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** A ref kept from a link opened before its opener was a member. */
export function heldShareRef(now = Date.now()): string | null {
  try {
    const raw = storage()?.getItem(HELD_KEY);
    if (!raw) return null;
    const held = JSON.parse(raw) as { ref?: unknown; at?: unknown };
    if (typeof held.ref !== 'string' || !REF.test(held.ref)) return null;
    if (typeof held.at !== 'number' || now - held.at > HOLD_MS) {
      forgetShareRef();
      return null;
    }
    return held.ref;
  } catch {
    return null;
  }
}

export function holdShareRef(ref: string, now = Date.now()): void {
  try {
    storage()?.setItem(HELD_KEY, JSON.stringify({ ref, at: now }));
  } catch {
    // Private browsing: counted, not kept.
  }
}

export function forgetShareRef(): void {
  try {
    storage()?.removeItem(HELD_KEY);
  } catch {
    // Nothing kept.
  }
}

export type Opened = 'held' | 'joined' | 'returned' | 'opened' | 'own' | null;

async function reportOpened(ref: string, fresh: boolean): Promise<Opened | 'failed'> {
  try {
    const { data, error } = (await getSupabase().rpc('share_link_opened', {
      p_ref: ref,
      p_fresh: fresh,
    })) as { data: unknown; error: unknown };
    if (error) return 'failed';
    return typeof data === 'string' ? (data as Opened) : null;
  } catch {
    return 'failed';
  }
}

/**
 * A link with a ref was just opened: counted, and kept until its opener is a
 * member if they are not one yet.
 */
export async function openedWithRef(ref: string): Promise<void> {
  if (!REF.test(ref)) return;
  holdShareRef(ref);
  const came = await reportOpened(ref, true);
  if (came !== 'held' && came !== 'failed') forgetShareRef();
}

/** Once a member: whether a link opened before brought them in. */
export async function settleHeldShareRef(): Promise<void> {
  const ref = heldShareRef();
  if (!ref) return;
  const came = await reportOpened(ref, false);
  // Still not a member (paused, say): kept, and let go after a month.
  if (came !== 'held' && came !== 'failed') forgetShareRef();
}

/** The ref in an address, and the address without it. */
export function takeRef(href: string): { ref: string; rest: string } | null {
  try {
    const url = new URL(href);
    const ref = url.searchParams.get(REF_PARAM);
    if (!ref) return null;
    url.searchParams.delete(REF_PARAM);
    return { ref: ref.trim().toLowerCase(), rest: `${url.pathname}${url.search}${url.hash}` };
  } catch {
    return null;
  }
}
