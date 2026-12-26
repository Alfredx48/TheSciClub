import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailSettings } from '@/routes/me/email-settings';

const db = vi.hoisted(() => {
  const row: Record<string, boolean> = {};
  return {
    row,
    optedOut: false,
    updates: [] as Record<string, boolean>[],
    digestSet: [] as boolean[],
  };
});

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => Promise.resolve({ data: db.row, error: null }) }),
      }),
      update: (values: Record<string, boolean>) => ({
        eq: (column: string, id: string) => {
          expect([column, id]).toEqual(['id', 'me']);
          db.updates.push(values);
          return Promise.resolve({ error: null });
        },
      }),
    }),
    rpc: (name: string, args?: { p_on?: boolean }) => {
      if (name === 'admin_digest_set') db.digestSet.push(args?.p_on === true);
      return Promise.resolve({ data: { optedOut: db.optedOut }, error: null });
    },
  }),
}));

beforeEach(() => {
  db.row = {
    email_messages: true,
    email_roundup: true,
    email_event_reminders: false,
    email_waiting: true,
  };
  db.optedOut = false;
  db.updates = [];
  db.digestSet = [];
});

describe('EmailSettings', () => {
  it('turns every email on with All of these, the Monday email too for an administrator, and only then reads All as on', async () => {
    render(<EmailSettings userId="me" isAdmin />);
    const all = await screen.findByRole('button', { name: /All of these/ });
    // Reminders are off and the rest on: some.
    expect(all).toHaveAttribute('aria-pressed', 'mixed');

    await userEvent.click(all);
    expect(db.updates).toEqual([
      {
        email_messages: true,
        email_roundup: true,
        email_event_reminders: true,
        email_waiting: true,
      },
    ]);
    expect(db.digestSet).toEqual([true]);
    expect(all).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: /Monday email/ }));
    expect(db.updates).toHaveLength(1);
    expect(db.digestSet).toEqual([true, false]);
  });

  it('shows no Monday email to a member who is not an administrator', async () => {
    render(<EmailSettings userId="me" isAdmin={false} />);
    await screen.findByRole('button', { name: /All of these/ });
    expect(screen.queryByRole('button', { name: /Monday email/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /All of these/ }));
    expect(db.updates).toHaveLength(1);
    expect(db.digestSet).toEqual([]);
  });
});
