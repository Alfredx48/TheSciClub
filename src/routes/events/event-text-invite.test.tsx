import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as EventInviteLib from '@/lib/event-invite';
import { ShareInviteButton } from '@/routes/events/event-text-invite';
import type { ClubEvent } from '@/types/domain';

/**
 * Share on an invite-only event (20261207190000). Every link it makes is a
 * club invite that counts against the organizer's allowance until it is used,
 * so one the share panel never sent is shared again on the next tap, not
 * thrown away for a new one.
 */

const api = vi.hoisted(() => ({ made: 0 }));
vi.mock('@/lib/event-invite', async (importOriginal) => ({
  ...(await importOriginal<typeof EventInviteLib>()),
  makeEventLinkInvite: () => {
    api.made += 1;
    return Promise.resolve({ ok: true, token: `link${String(api.made)}` });
  },
}));

const EVENT = { id: 'ev1', title: 'Board dinner' } as ClubEvent;
const shared: string[] = [];
let next: 'shared' | 'AbortError' | 'NotAllowedError' = 'shared';

beforeEach(() => {
  api.made = 0;
  shared.length = 0;
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: ({ text }: { text: string }) => {
      shared.push(text);
      return next === 'shared' ? Promise.resolve() : Promise.reject(new DOMException('', next));
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, 'share');
});

describe('Share on an invite-only event', () => {
  it('shares a link the panel did not send again, and a new one once it was sent', async () => {
    const user = userEvent.setup();
    render(<ShareInviteButton event={EVENT} />);
    const button = screen.getByRole('button', { name: 'Share this event' });

    next = 'AbortError';
    await user.click(button);
    next = 'NotAllowedError';
    await user.click(button);
    expect(await screen.findByRole('status')).toHaveTextContent('Your invitation is ready');
    next = 'shared';
    await user.click(button);
    expect(api.made).toBe(1);
    expect(new Set(shared).size).toBe(1);
    expect(shared[0]).toContain('/e/ev1?text=link1');

    await user.click(button);
    expect(api.made).toBe(2);
    expect(shared.at(-1)).toContain('/e/ev1?text=link2');
  });
});
