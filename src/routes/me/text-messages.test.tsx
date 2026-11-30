import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SmsOptInForm } from '@/routes/me/text-messages';

// The owner, 2026-11-30: the form starts with a number the account already
// has. Consent to texts must still be the member's own tick (Twilio's campaign,
// the Terms): a number given for something else is never a yes.
describe('the form to say yes to texts', () => {
  it('starts with a known number, but never with the box ticked', async () => {
    const onSubmit = vi.fn();
    render(
      <MemoryRouter>
        <SmsOptInForm suggested="16507039945" onSubmit={onSubmit} />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Mobile number')).toHaveValue('(650) 703-9945');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    const send = screen.getByRole('button', { name: 'Text me' });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(send);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
