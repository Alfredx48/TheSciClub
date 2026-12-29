import { useEffect, useState } from 'react';

type Purpose = 'proof' | 'reset' | 'forgot';
interface Sent {
  address: string;
  at: number;
  open: boolean;
}

/** Per tab, never store codes. Only Forgot can restore a signed-out screen. */
export function lastEmail(purpose: Purpose): Sent | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(`club:mail:${purpose}`) ?? 'null',
    ) as Partial<Sent> | null;
    if (
      typeof value?.address === 'string' &&
      typeof value.at === 'number' &&
      value.at <= Date.now() &&
      Date.now() - value.at < 3600000
    ) {
      return { address: value.address, at: value.at, open: value.open === true };
    }
  } catch {
    /* Storage unavailable. */
  }
  return null;
}
export function rememberEmail(purpose: Purpose, address: string, at = Date.now(), open = true) {
  try {
    sessionStorage.setItem(
      `club:mail:${purpose}`,
      JSON.stringify({ address: address.trim().toLowerCase(), at, open }),
    );
  } catch {
    /* Keep the current screen working. */
  }
}

export function useEmailWait(purpose: Purpose, address: string) {
  const [recent, setRecent] = useState(() => lastEmail(purpose));
  const normalized = address.trim().toLowerCase();
  const at = recent?.address === normalized ? recent.at : 0;
  const [now, setNow] = useState(Date.now);
  const seconds = Math.min(60, Math.max(0, Math.ceil((at + 60000 - now) / 1000)));
  const active = seconds > 0;
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      setNow(Date.now());
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active]);
  function sent(to = normalized) {
    const time = Date.now();
    rememberEmail(purpose, to, time);
    setRecent({ address: to.trim().toLowerCase(), at: time, open: true });
    setNow(time);
  }
  return { seconds, sent, at };
}

export function clearEmailWaits() {
  try {
    for (const purpose of ['proof', 'reset', 'forgot'])
      sessionStorage.removeItem(`club:mail:${purpose}`);
  } catch {
    /* No tab storage. */
  }
}

export function waitLabel(seconds: number) {
  return `Send again in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
