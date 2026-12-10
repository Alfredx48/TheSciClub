import { renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetOrganizationDescriptions } from '@/lib/organization-descriptions';
import {
  ORGANIZATIONS_FRESH_MS,
  ORGANIZATIONS_STORAGE_KEY,
  useOrganizations,
} from '@/lib/organizations';
import { calendarChanged, directoryChanged, forgetSharedReads } from '@/lib/shared-reads';

interface Read {
  data: unknown[] | null;
  error: null;
}
let finishRead: ((read: Read) => void) | null = null;
let readCount = 0;

// One read for the whole club, finished when the test says.
vi.mock('@/lib/read-pages', () => ({
  readPages: () => {
    readCount += 1;
    return new Promise<Read>((resolve) => {
      finishRead = resolve;
    });
  },
}));

const ROW = {
  id: 'o1',
  short_code: 'NCS',
  name: 'NorCal SCI',
  city: null,
  description: null,
  tags: [],
  can_invite: true,
  logo_path: null,
};

function Names({ id }: { id: string }) {
  const { organizations, loading } = useOrganizations();
  return <p data-testid={id}>{loading ? 'loading' : organizations.map((o) => o.name).join()}</p>;
}

/** Finishes the read in the gap between a screen being drawn and its effects running. */
function FinishDuringCommit() {
  useLayoutEffect(() => {
    finishRead?.({ data: [ROW], error: null });
  }, []);
  return null;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('the organizations list shared between screens', () => {
  // Real scheduling, not act(): act runs effects straight after the commit,
  // which closes the gap this is about.
  const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
  const wasActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
  afterEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment;
    readCount = 0;
    finishRead = null;
    localStorage.clear();
  });

  // Another screen's read can land after a screen is drawn as loading but
  // before its effect runs (lazy screens and transitions make that gap
  // common). The effect then sees a fresh list and starts no read of its own,
  // so the screen has to take the list it found, or it says loading for good.
  it('reaches a screen drawn while another screen was still reading', async () => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    const first = document.createElement('div');
    const second = document.createElement('div');
    document.body.append(first, second);
    const firstRoot = createRoot(first);
    const secondRoot = createRoot(second);

    firstRoot.render(<Names id="first" />);
    await settle();
    expect(first.textContent).toBe('loading');

    secondRoot.render(
      <>
        <Names id="second" />
        <FinishDuringCommit />
      </>,
    );
    await settle();

    expect(first.textContent).toBe('NorCal SCI');
    expect(second.textContent).toBe('NorCal SCI');

    firstRoot.unmount();
    secondRoot.unmount();
    first.remove();
    second.remove();
  });

  it('keeps the description-less list on the device for 15 minutes and clears it on sign-out, pause, block, and org writes', async () => {
    const first = renderHook(() => useOrganizations());
    finishRead?.({ data: [ROW], error: null });
    await waitFor(() => {
      expect(first.result.current.loading).toBe(false);
    });
    expect(readCount).toBe(1);

    // Saved on device without descriptions (descriptions live in club:organization-descriptions).
    const saved = JSON.parse(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY) ?? 'null') as {
      at: number;
      organizations: { id: string; description: string }[];
    } | null;
    expect(saved?.organizations).toHaveLength(1);
    expect(saved?.organizations[0]).toMatchObject({ id: 'o1', description: '' });
    first.unmount();

    // Fresh reload from localStorage within 15 minutes asks the network for nothing.
    localStorage.setItem(
      'club:organization-descriptions',
      JSON.stringify({ at: Date.now(), byId: { o1: 'Long description' } }),
    );
    const second = renderHook(() => useOrganizations());
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.organizations[0]?.name).toBe('NorCal SCI');
    expect(readCount).toBe(1);
    second.unmount();

    // Block (directoryChanged) clears both the device organizations list and descriptions.
    directoryChanged();
    expect(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem('club:organization-descriptions')).toBeNull();

    // Re-populate and confirm pause (forgetSharedReads({ keepOwnRow: true })) clears both.
    const third = renderHook(() => useOrganizations());
    finishRead?.({ data: [ROW], error: null });
    await waitFor(() => {
      expect(third.result.current.loading).toBe(false);
    });
    localStorage.setItem(
      'club:organization-descriptions',
      JSON.stringify({ at: Date.now(), byId: { o1: 'Long description' } }),
    );
    expect(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY)).not.toBeNull();
    forgetSharedReads({ keepOwnRow: true });
    expect(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem('club:organization-descriptions')).toBeNull();
    third.unmount();

    // Re-populate and confirm calendar/org write clears the organizations cache at once.
    const fourth = renderHook(() => useOrganizations());
    finishRead?.({ data: [ROW], error: null });
    await waitFor(() => {
      expect(fourth.result.current.loading).toBe(false);
    });
    expect(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY)).not.toBeNull();
    calendarChanged();
    expect(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY)).toBeNull();
    fourth.unmount();

    // Expired device cache (> 15 min) is dropped and re-read.
    localStorage.setItem(
      ORGANIZATIONS_STORAGE_KEY,
      JSON.stringify({
        at: Date.now() - ORGANIZATIONS_FRESH_MS - 1,
        organizations: [{ id: 'o1', name: 'Stale' }],
      }),
    );
    const before = readCount;
    const fifth = renderHook(() => useOrganizations());
    expect(readCount).toBe(before + 1);
    // If sign-out happens while that read is in flight, the late response must not write back to localStorage.
    forgetSharedReads();
    finishRead?.({ data: [ROW], error: null });
    await settle();
    expect(localStorage.getItem(ORGANIZATIONS_STORAGE_KEY)).toBeNull();
    forgetOrganizationDescriptions();
    fifth.unmount();
  });
});
