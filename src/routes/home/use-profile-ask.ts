import { useEffect, useState } from 'react';
import { afterFirstContent } from '@/lib/page-speed';
import type { ProfileAsk } from '@/routes/home/profile-card';

const HIDDEN_KEY = 'sciclub.profileCardHiddenUntil';
const WEEK = 7 * 86_400_000;
const MONTH = 30 * 86_400_000;

function hiddenNow(): boolean {
  try {
    const until = Number(window.localStorage.getItem(HIDDEN_KEY));
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

function hideFor(span: number): void {
  try {
    window.localStorage.setItem(HIDDEN_KEY, String(Date.now() + span));
  } catch {
    // Shown again next time, which is the harmless way to fail.
  }
}

/**
 * Deferred wrapper for Home's profile nudge: waits for first content before
 * loading profile-card / profile-api / questions.ts, keeping them out of the
 * initial boot bundle.
 */
export function useDeferredProfileAsk(
  memberId: string | null,
  ready: () => Promise<void> = afterFirstContent,
) {
  const [ask, setAsk] = useState<ProfileAsk | null>(null);
  useEffect(() => {
    if (!memberId || hiddenNow()) return;
    let cancelled = false;
    void ready()
      .then(() => {
        if (cancelled) return null;
        return Promise.all([
          import('@/routes/profile/profile-api'),
          import('@/routes/home/profile-card'),
        ]);
      })
      .then((loaded) => {
        if (!loaded || cancelled) return null;
        const [api, card] = loaded;
        return Promise.all([api.loadAnswers(), api.hasPhoto()]).then(([read, photo]) => ({
          read,
          photo,
          card,
        }));
      })
      .then((result) => {
        if (!result || cancelled || !result.read.ok) return;
        const next = result.card.nextProfileAsk(
          result.read.answers,
          result.read.declined,
          result.photo,
        );
        if (next?.kind === 'rest') hideFor(WEEK);
        setAsk(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [memberId, ready]);
  const notNow = () => {
    hideFor(ask?.kind === 'rest' ? MONTH : WEEK);
    setAsk(null);
  };
  return { ask, notNow };
}
