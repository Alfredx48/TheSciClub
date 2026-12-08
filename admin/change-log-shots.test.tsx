import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Shots } from './change-log';

// A screenshot opened in a new tab left a phone with no way back (the owner, 2026-12-01): it
// opens over the page instead, on the screen it is of, with that screen's before and after
// together (2026-12-07); the change's other screens are a step away, and it closes.
describe('a change’s screenshots', () => {
  it('open over the page a screen at a time, step through, and close back to where they were', async () => {
    const user = userEvent.setup();
    render(
      <Shots
        title="Chat scrolls"
        from="/shots/"
        list={[
          { label: 'Before: Chat', file: 'a.jpg' },
          { label: 'After: Chat', file: 'b.jpg' },
          { label: 'Before: Chat, keyboard up', file: 'c.jpg' },
          { label: 'After: Chat, keyboard up', file: 'd.jpg' },
        ]}
      />,
    );
    const opener = screen.getByRole('button', { name: /^Open After: Chat, keyboard up · 4 of 4/ });
    await user.click(opener);
    const dialog = within(screen.getByRole('dialog'));
    // On the screen the picture is of, the second of two.
    expect(dialog.getByText(/^Screen 2 of 2/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Next screen' })).toBeDisabled();
    // A screen's before and after are together, each named.
    const page = within(dialog.getByRole('region', { name: 'Chat, keyboard up' }));
    expect(page.getByRole('img', { name: /^Before: Chat, keyboard up/ })).toHaveAttribute(
      'src',
      '/shots/c.jpg',
    );
    expect(page.getByRole('img', { name: /^After: Chat, keyboard up/ })).toHaveAttribute(
      'src',
      '/shots/d.jpg',
    );

    await user.click(dialog.getByRole('button', { name: 'Previous screen' }));
    expect(dialog.getByText(/^Screen 1 of 2/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Previous screen' })).toBeDisabled();

    await user.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
