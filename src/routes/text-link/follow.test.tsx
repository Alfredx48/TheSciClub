import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { useTextLinkCode } from './follow';

const codes: Record<string, string> = {
  k3x9p: '/chat/rooms/r1/topics/t1?post=p1',
  away2: '//elsewhere.example/x',
};

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (_name: string, args: { p_code: string }) =>
      Promise.resolve({ data: codes[args.p_code] ?? null, error: null }),
  }),
}));

function Here() {
  const location = useLocation();
  return <p>at {`${location.pathname}${location.search}`}</p>;
}

function Notifications() {
  useTextLinkCode();
  return <Here />;
}

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/notifications" element={<Notifications />} />
        <Route path="*" element={<Here />} />
      </Routes>
    </MemoryRouter>,
  );
}

// Texts link to /notifications?t=<code> (2026-12-15), so an iPhone app from
// before the codes still opens somewhere useful; this one goes on.
describe('a notification text link', () => {
  it('goes on to what the text was about', async () => {
    open('/notifications?t=k3x9p');
    expect(await screen.findByText('at /chat/rooms/r1/topics/t1?post=p1')).toBeTruthy();
  });

  it('stays on the notifications for a code that goes nowhere or out of the club', async () => {
    open('/notifications?t=zzzzz');
    expect(await screen.findByText('at /notifications')).toBeTruthy();
    cleanup();
    open('/notifications?t=away2');
    expect(await screen.findByText('at /notifications')).toBeTruthy();
  });
});
