import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemberOrganizations } from '@/routes/admin/member-organizations';

const db = vi.hoisted(() => ({
  memberships: [] as { organization_id: string; joined_via: string; is_org_admin: boolean }[],
  calls: [] as { name: string; args: Record<string, unknown> }[],
  refusal: null as { message: string; code: string } | null,
}));

const club = { id: 'club', name: 'The SCI Club' };
const craig = { id: 'craig', name: 'Craig Hospital' };

vi.mock('@/lib/organizations', () => ({
  useOrganizations: () => ({
    organizations: [club, craig],
    byId: new Map([
      [club.id, club],
      [craig.id, craig],
    ]),
    loading: false,
  }),
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      db.calls.push({ name, args });
      if (name === 'admin_member_organizations')
        return Promise.resolve({ data: db.memberships, error: null });
      if (name === 'admin_set_organization_member') {
        if (db.refusal) return Promise.resolve({ data: null, error: db.refusal });
        const id = String(args.p_organization);
        db.memberships = args.p_belongs
          ? [...db.memberships, { organization_id: id, joined_via: 'added', is_org_admin: false }]
          : db.memberships.filter((m) => m.organization_id !== id);
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));

beforeEach(() => {
  db.memberships = [{ organization_id: 'club', joined_via: 'invite', is_org_admin: false }];
  db.calls = [];
  db.refusal = null;
});

describe('a member’s organizations, for an administrator', () => {
  it('lists them with how they joined', async () => {
    render(<MemberOrganizations memberId="sam" />);
    expect(await screen.findByText('The SCI Club')).toBeInTheDocument();
    expect(screen.getByText('Joined by an invite for it')).toBeInTheDocument();
    expect(db.calls[0]).toEqual({ name: 'admin_member_organizations', args: { p_member: 'sam' } });
  });

  // The owner, 2026-12-12: "People keep getting added as members of The SCI
  // Club when they should be members of Craig Hospital."
  it('moves somebody from The SCI Club to Craig Hospital', async () => {
    render(<MemberOrganizations memberId="sam" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove from The SCI Club' }));
    expect(await screen.findByText('Not a member of any organization.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Add to an organization' }));
    await userEvent.click(screen.getByRole('option', { name: /^Craig Hospital/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    const list = await screen.findByRole('list');
    expect(within(list).getByText('Craig Hospital')).toBeInTheDocument();
    expect(within(list).queryByText('The SCI Club')).toBeNull();
    expect(db.calls.filter((c) => c.name === 'admin_set_organization_member')).toEqual([
      {
        name: 'admin_set_organization_member',
        args: { p_member: 'sam', p_organization: 'club', p_belongs: false },
      },
      {
        name: 'admin_set_organization_member',
        args: { p_member: 'sam', p_organization: 'craig', p_belongs: true },
      },
    ]);
  });

  it('does not offer an organization they are already in', async () => {
    render(<MemberOrganizations memberId="sam" />);
    await screen.findByText('The SCI Club');
    await userEvent.click(screen.getByRole('combobox', { name: 'Add to an organization' }));
    expect(screen.queryByRole('option', { name: /^The SCI Club/ })).toBeNull();
    expect(screen.getByRole('option', { name: /^Craig Hospital/ })).toBeInTheDocument();
  });

  it('says what the database says when it refuses', async () => {
    db.memberships = [{ organization_id: 'craig', joined_via: 'org_admin', is_org_admin: true }];
    db.refusal = {
      message: 'They are an org admin of it. Unlink them under Representatives first.',
      code: '42501',
    };
    render(<MemberOrganizations memberId="sam" />);
    expect(await screen.findByText('Org admin')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove from Craig Hospital' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Representatives|not removed/);
    });
    expect(screen.getByText('Craig Hospital')).toBeInTheDocument();
  });
});
