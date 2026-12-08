import type { RsvpStatus } from '@/types/domain';

export interface Registration {
  eventId: string;
  status: RsvpStatus;
  name: string;
  email: string;
  phone: string;
  /** The hosting organization's name, for the welcome page. */
  organizer?: string;
}

/*
 * The registration just made, kept on this device so the welcome page can
 * say so, the join form can start from it, and the app can open the event
 * once its owner is in. The club keeps its own copy (event_registrations);
 * this one is only the device's way back to the event.
 */

const PENDING_KEY = 'sciclub.eventRegistration';

/**
 * How long the welcome page says "You're on our list". The registration itself
 * is kept until its owner is in, but the line is news only for a day: kept for
 * ever, it greeted whoever opened the club in that browser weeks later (the
 * owner, 2026-11-10).
 */
const ON_THE_LIST_MS = 24 * 60 * 60 * 1000;

export function keepPendingRegistration(registration: Registration): void {
  try {
    window.localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ ...registration, keptAt: Date.now() }),
    );
  } catch {
    // Private browsing: the registration is kept by the club all the same.
  }
}

export function pendingRegistration(): Registration | null {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Registration>;
    if (typeof value.eventId !== 'string' || typeof value.email !== 'string') return null;
    return {
      eventId: value.eventId,
      status: value.status === 'interested' ? 'interested' : 'going',
      name: typeof value.name === 'string' ? value.name : '',
      email: value.email,
      phone: typeof value.phone === 'string' ? value.phone : '',
      ...(typeof value.organizer === 'string' ? { organizer: value.organizer } : {}),
    };
  } catch {
    return null;
  }
}

/** Whether the kept registration was made recently enough to greet its owner with. */
export function registeredRecently(now = Date.now()): boolean {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw || pendingRegistration() === null) return false;
    const { keptAt } = JSON.parse(raw) as { keptAt?: unknown };
    // One kept before the day's limit carries no time: not news.
    return typeof keptAt === 'number' && now - keptAt >= 0 && now - keptAt < ON_THE_LIST_MS;
  } catch {
    return false;
  }
}

export function forgetPendingRegistration(): void {
  try {
    window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing kept.
  }
}
