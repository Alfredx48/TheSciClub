import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Shots } from './change-log';

// A screenshot opened in a new tab left a phone with no way back (the owner, 2026-12-01): it
// opens over the page instead, steps through the change's others, and closes.
describe('a change’s screenshots', () => {
  it('open over the page, step through, and close back to where they were', async () => {
    const user = userEvent.setup();
    render(
      <Shots
        title="Chat scrolls"
        from="/shots/"
        list={[
          { label: 'Before', file: 'a.jpg' },
          { label: 'After', file: 'b.jpg' },
        ]}
      />,
    );
    const first = screen.getByRole('button', { name: /^Open Before · 1 of 2/ });
    await user.click(first);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Before · 1 of 2/ })).toHaveAttribute(
      'src',
      '/shots/a.jpg',
    );

    await user.click(screen.getByRole('button', { name: 'Next screenshot' }));
    expect(screen.getByRole('img', { name: /^After · 2 of 2/ })).toHaveAttribute(
      'src',
      '/shots/b.jpg',
    );

    // The round close control, at the top: the area beside the picture has the same name.
    const close = screen.getAllByRole('button', { name: 'Close' }).at(0);
    if (close) await user.click(close);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(first).toHaveFocus();
  });
});
