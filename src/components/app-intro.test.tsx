import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppIntro } from '@/components/app-intro';
import { markIntroPending } from '@/lib/app-intro';

vi.mock('@/lib/account', () => {
  const member = { status: 'member', userId: 'u1', isAdmin: false, displayName: 'Test' };
  return { useAccount: () => member };
});

function Screens() {
  const navigate = useNavigate();
  return (
    <>
      <Routes>
        <Route path="/home" element={<div data-intro="home-ask">Ask</div>} />
        <Route
          path="/chat"
          element={
            <>
              <div data-intro="chat-kinds">Kinds</div>
              <div data-intro="chat-room">Room</div>
            </>
          }
        />
        <Route path="*" element={null} />
      </Routes>
      <button type="button" onClick={() => void navigate('/chat')}>
        Open Chats
      </button>
      <button type="button" onClick={() => void navigate('/home')}>
        Open Home
      </button>
    </>
  );
}

function show(at = '/home') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Screens />
      <AppIntro />
    </MemoryRouter>,
  );
}

// jsdom lays nothing out, so every element would count as hidden.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('AppIntro', () => {
  it("shows a new member each tab's tips the first time it opens, and only then", async () => {
    // Nothing for a member who did not just sign up.
    const before = show();
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
    before.unmount();

    markIntroPending('u1');
    const first = show();
    expect(await screen.findByText(/Ask a question and get answers/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Chats has two, one after the other; Home's do not come back.
    fireEvent.click(screen.getByRole('button', { name: 'Open Chats' }));
    expect(await screen.findByText(/private discussions/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/topic-based rooms. You can start/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Home' }));
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
    first.unmount();

    // Nor after a reload.
    show('/chat');
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
