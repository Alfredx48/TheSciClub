import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Renewal } from '@/routes/admin/renewals';
import { AdminSite } from './site';

const state = vi.hoisted(() => ({
  row: null as { is_admin: boolean; display_name: string } | null,
  signOut: vi.fn(),
  renewals: [] as Renewal[],
}));

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: () =>
        Promise.resolve({ data: { session: { user: { id: 'someone' } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signOut: () => {
        state.signOut();
        return Promise.resolve({ error: null });
      },
    },
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: () => Promise.resolve({ data: state.row, error: null }),
      };
      return query;
    },
    // The change log's comments, which the site reads for its banner and Discussion: none.
    rpc: () => Promise.resolve({ data: [], error: null }),
  }),
}));
vi.mock('@/routes/admin/stats-section', () => ({
  StatsSection: () => <p>The club’s stats</p>,
}));
// Read on every render for the tab's count; renewals-section.test.tsx tests the list.
vi.mock('@/routes/admin/renewals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRenewals: () => ({ renewals: state.renewals, error: null, reload: () => undefined }),
}));
vi.mock('./watch', () => ({
  Health: () => <p>The club’s health</p>,
  Crashes: () => null,
  Sent: () => null,
  Releases: () => null,
}));

beforeEach(() => {
  state.signOut.mockClear();
  state.renewals = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))),
  );
});

// The owner, 2026-11-22: admin.thesciclub.com is for the club's administrators.
// The database refuses their reads to anybody else; the site signs them out too.
describe('the admin site', () => {
  it.each([
    [{ is_admin: false, display_name: 'Member' }, false],
    [null, false],
    [{ is_admin: true, display_name: 'Admin' }, true],
  ])('lets in only an administrator (%o)', async (row, admitted) => {
    state.row = row;
    render(
      <MemoryRouter>
        <AdminSite />
      </MemoryRouter>,
    );
    if (admitted) {
      await screen.findByText('The club’s health');
      expect(state.signOut).not.toHaveBeenCalled();
    } else {
      await screen.findByText('This site is for the club’s administrators only.');
      await waitFor(() => {
        expect(state.signOut).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByText('The club’s health')).toBeNull();
    }
  });

  // Moved here from the app's Admin (the owner, 2026-12-02).
  it('counts on Keys & renewals what wants renewing', async () => {
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const renewal = (id: string, expiresOn: string | null): Renewal => ({
      id,
      name: id,
      purpose: '',
      steps: [],
      expires: true,
      expiresOn,
      signInProvider: null,
    });
    state.row = { is_admin: true, display_name: 'Admin' };
    state.renewals = [
      renewal('soon', inDays(10)),
      renewal('gone', inDays(-3)),
      renewal('later', inDays(200)),
      renewal('undated', null),
    ];
    render(
      <MemoryRouter>
        <AdminSite />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('tab', { name: 'Keys & renewals, 2 to renew' }),
    ).toBeInTheDocument();
  });
});
