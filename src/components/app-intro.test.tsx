import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppIntro } from '@/components/app-intro';
import { introPending, markIntroPending } from '@/lib/app-intro';

vi.mock('@/lib/account', () => {
  const member = { status: 'member', userId: 'u1', isAdmin: false, displayName: 'Test' };
  return { useAccount: () => member };
});

function Screens() {
  return (
    <Routes>
      <Route path="/home" element={<div data-intro="home-ask">Ask</div>} />
      <Route
        path="/peers"
        element={
          <button type="button" data-intro="peers-map">
            Map
          </button>
        }
      />
      <Route path="*" element={null} />
    </Routes>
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
  it('walks a new member through from Home once, and not again after Skip', async () => {
    // Nothing for a member who did not just sign up.
    const before = show();
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
    before.unmount();

    markIntroPending('u1');
    // Waits for Home: not on another tab.
    const elsewhere = show('/peers');
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
    elsewhere.unmount();

    const first = show();
    expect(await screen.findByText(/Ask a question and get answers/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/Click the map to see peers/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(introPending('u1')).toBe(false);
    first.unmount();

    show();
    await act(() => Promise.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
