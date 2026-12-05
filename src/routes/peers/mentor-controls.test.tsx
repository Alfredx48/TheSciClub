import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrganization } from '@/test/factory';
import type { RepresentedOrganization } from '@/types/domain';

const state = vi.hoisted(() => ({
  mine: new Set<string>(),
  admin: false,
  memberships: new Map<string, string[]>(),
  grant: vi.fn(),
  revoke: vi.fn(),
  announce: vi.fn(),
}));

vi.mock('@/lib/account', () => ({
  useAccount: () => ({ status: 'member', userId: 'me', isAdmin: state.admin, displayName: 'Alex' }),
}));
vi.mock('@/lib/organization-members', () => ({
  useMemberOrganizations: (id: string | undefined) => (id ? (state.memberships.get(id) ?? []) : []),
}));
vi.mock('@/lib/organization-representatives', () => ({
  useMyOrganizations: () => ({ ids: state.mine, loading: false }),
}));
vi.mock('@/lib/organizations', () => {
  const ncs = makeOrganization({ id: 'ncs', name: 'NorCal SCI', shortCode: 'NCS' });
  const blz = makeOrganization({ id: 'blz', name: 'BlazeSports', shortCode: 'BLZ' });
  const row = makeOrganization({ id: 'row', name: 'Adaptive Rowing', shortCode: 'ROW' });
  const far = makeOrganization({ id: 'far', name: 'Far Away Club', shortCode: 'FAR' });
  return {
    useOrganizations: () => ({
      organizations: [ncs, blz, row, far],
      byId: new Map([
        ['ncs', ncs],
        ['blz', blz],
        ['row', row],
        ['far', far],
      ]),
      loading: false,
      error: null,
      reload: () => undefined,
    }),
  };
});
vi.mock('@/lib/organization-mentors', () => ({
  grantMentor: (...args: unknown[]) => state.grant(...args) as Promise<{ ok: boolean }>,
  revokeMentor: (...args: unknown[]) => state.revoke(...args) as Promise<{ ok: boolean }>,
}));
vi.mock('@/lib/announce', () => ({ useAnnounce: () => state.announce }));
vi.mock('@/lib/photos', () => ({ usePhotoUrl: () => null }));

const { MentorSheet, mentorActionLabel, useMentorActions } = await import(
  '@/routes/peers/mentor-controls'
);

/** The ••• lines as the profile draws them, and the error under them. */
function Harness(props: {
  memberId: string;
  mentorOf: RepresentedOrganization[];
  onChange: (next: RepresentedOrganization[]) => void;
  memberOrganizations?: string[];
}) {
  const { actions, run, error } = useMentorActions({ ...props, displayName: 'Nicole' });
  return (
    <>
      {actions.map((action) => (
        <button
          key={action.organization.id}
          type="button"
          onClick={() => {
            run(action);
          }}
        >
          {mentorActionLabel(action)}
        </button>
      ))}
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}

const NCS: RepresentedOrganization = {
  id: 'ncs',
  name: 'NorCal SCI',
  shortCode: 'NCS',
  logoPath: null,
};

function renderIt(
  mentorOf: RepresentedOrganization[] = [],
  memberId = 'nicole',
  memberOrganizations: string[] = [],
) {
  const onChange = vi.fn();
  render(
    <Harness
      memberId={memberId}
      mentorOf={mentorOf}
      onChange={onChange}
      memberOrganizations={memberOrganizations}
    />,
  );
  return onChange;
}

beforeEach(() => {
  state.mine = new Set(['ncs']);
  state.admin = false;
  state.memberships = new Map();
  state.grant.mockReset().mockResolvedValue({ ok: true });
  state.revoke.mockReset().mockResolvedValue({ ok: true });
  state.announce.mockReset();
});

// The owner, 2026-10-28: an organization's admins make its mentors.
describe('making a mentor from a profile', () => {
  it('lets an org admin make a member a mentor of their organization', async () => {
    const onChange = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Make mentor for NorCal SCI' }));
    expect(state.grant).toHaveBeenCalledWith('ncs', 'nicole');
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith([NCS]);
    });
    expect(state.announce).toHaveBeenCalledWith('Nicole is now a mentor of NorCal SCI.');
  });

  it('removes them as its mentor', async () => {
    const onChange = renderIt([NCS]);
    await userEvent.click(screen.getByRole('button', { name: 'Remove as mentor for NorCal SCI' }));
    expect(state.revoke).toHaveBeenCalledWith('ncs', 'nicole');
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith([]);
    });
  });

  it('says so when the database refuses', async () => {
    state.grant.mockResolvedValue({
      ok: false,
      error: 'Only that organization’s admins can make its mentors.',
    });
    const onChange = renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Make mentor for NorCal SCI' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only that organization');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows nothing to a member who is no org admin', () => {
    state.mine = new Set();
    renderIt();
    expect(screen.queryByRole('button', { name: /mentor/ })).not.toBeInTheDocument();
  });

  // The owner, 2026-12-03: a club administrator may make mentors for any
  // organization, so is offered theirs and the member's as well.
  it('offers a club administrator the organizations they and the member belong to', () => {
    state.admin = true;
    state.memberships = new Map([['me', ['blz']]]);
    renderIt([], 'nicole', ['row']);
    for (const name of ['NorCal SCI', 'BlazeSports', 'Adaptive Rowing']) {
      expect(screen.getByRole('button', { name: `Make mentor for ${name}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Far Away Club/ })).not.toBeInTheDocument();
  });

  it('offers a member who is no club administrator only the organizations they are an org admin of', () => {
    state.memberships = new Map([['me', ['blz']]]);
    renderIt([], 'nicole', ['row']);
    expect(screen.getAllByRole('button', { name: /mentor/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Make mentor for NorCal SCI' })).toBeInTheDocument();
  });

  it('shows nothing on their own profile', () => {
    renderIt([], 'me');
    expect(screen.queryByRole('button', { name: /mentor/ })).not.toBeInTheDocument();
  });
});

function SheetHarness({ mentorOf }: { mentorOf: RepresentedOrganization[] }) {
  const { actions, run, error } = useMentorActions({
    memberId: 'nicole',
    displayName: 'Nicole',
    mentorOf,
    onChange: () => undefined,
  });
  return (
    <MentorSheet
      displayName="Nicole"
      actions={actions}
      run={run}
      error={error}
      onClose={() => undefined}
    />
  );
}

// The owner, 2026-11-03: an org admin of several chooses which, in little room.
describe('an org admin of more than one organization', () => {
  it('ticks the organizations they mentor for, and ticking one makes them its mentor', async () => {
    state.mine = new Set(['ncs', 'blz']);
    render(<SheetHarness mentorOf={[NCS]} />);
    expect(screen.getByRole('heading', { name: 'Make Nicole a mentor for' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'NorCal SCI' })).toBeChecked();
    const blaze = screen.getByRole('checkbox', { name: 'BlazeSports' });
    expect(blaze).not.toBeChecked();
    await userEvent.click(blaze);
    expect(state.grant).toHaveBeenCalledWith('blz', 'nicole');
    await userEvent.click(screen.getByRole('checkbox', { name: 'NorCal SCI' }));
    expect(state.revoke).toHaveBeenCalledWith('ncs', 'nicole');
  });
});
