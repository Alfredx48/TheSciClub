import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AuthEmail from '@/lib/auth-email';
import type { InviteRequest } from '@/lib/invite-requests';
import type * as PhoneSignIn from '@/lib/phone-sign-in';

const asked = vi.hoisted(() => ({ requests: [] as unknown[], error: null as string | null }));

type Asked = Pick<InviteRequest, 'name' | 'email' | 'note'> & { phone?: string };

vi.mock('@/lib/invite-requests', () => ({
  requestClubInvite: (request: Asked) => {
    asked.requests.push(request);
    return Promise.resolve(
      asked.error ? { ok: false, error: asked.error } : { ok: true, value: null },
    );
  },
}));

// Who is a member already (the owner, 2026-12-07): an address or number that
// takes a sign-in code belongs to an account. Members' here; anybody else's not.
const codes = vi.hoisted(() => ({
  members: [] as string[],
  sent: [] as string[],
  checked: [] as string[],
}));

vi.mock('@/lib/auth-email', async (original) => ({
  ...(await original<typeof AuthEmail>()),
  sendEmailSignInCode: (email: string) => {
    if (!codes.members.includes(email)) {
      return Promise.resolve({ ok: false, error: 'No account uses this email.', noAccount: true });
    }
    codes.sent.push(email);
    return Promise.resolve({ ok: true });
  },
  verifySignUpCode: (email: string, code: string) => {
    codes.checked.push(`${email}:${code}`);
    return Promise.resolve({ ok: true });
  },
}));

vi.mock('@/lib/phone-sign-in', async (original) => ({
  ...(await original<typeof PhoneSignIn>()),
  sendCodeIfMember: (phone: string) => {
    const member = codes.members.includes(phone);
    if (member) codes.sent.push(phone);
    return Promise.resolve({ ok: true, member });
  },
  verifySignInCode: (phone: string, code: string) => {
    codes.checked.push(`${phone}:${code}`);
    return Promise.resolve({ ok: true });
  },
}));

beforeEach(() => {
  asked.requests = [];
  asked.error = null;
  codes.members = [];
  codes.sent = [];
  codes.checked = [];
  window.sessionStorage.clear();
});

const { default: RequestInvitePage } = await import('@/routes/request-invite/page');
const { InviteRequestPanel } = await import('@/routes/request-invite/request-panel');

function Address() {
  const { pathname, hash } = useLocation();
  return <p data-testid="address">{pathname + hash}</p>;
}

function open(state?: unknown, hash = '') {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/request-invite', state, hash }]}>
      <Address />
      <Routes>
        <Route path="/request-invite" element={<RequestInvitePage />} />
        <Route path="/join" element={<h1>Join</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

// The owner, 2026-11-02: no list to choose from, the request goes to one person.
describe('asking for an invite', () => {
  // From Welcome back when no account was found (the owner, 2026-12-08).
  it('fills in the number Welcome back tried', () => {
    open({ phone: '5105550142' });
    expect(screen.getByLabelText('Mobile number')).toHaveValue('(510) 555-0142');
  });

  // From the wiki's update form (2026-12-29): one tap sends it.
  it('fills in what the wiki passed on, and takes it out of the address', async () => {
    const words = { name: 'Sample Person', email: 'sample@example.com', note: 'I just updated X' };
    open(undefined, `#${new URLSearchParams(words)}`);
    expect(screen.getByTestId('address')).toHaveTextContent(/^\/request-invite$/);
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Request sent')).toBeInTheDocument();
    expect(asked.requests).toEqual([words]);
  });

  it('fills in the address Welcome back tried', () => {
    open({ email: 'nobody@example.com' });
    expect(screen.getByLabelText('Email')).toHaveValue('nobody@example.com');
  });

  it('is a short form with nobody to choose', () => {
    open();
    expect(screen.getByText('Joining The SCI Club is by invitation only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ask / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  });

  it('sends the name, email and how they heard of the club', async () => {
    open();
    await userEvent.type(screen.getByLabelText('Your name'), 'Dana Ruiz');
    await userEvent.type(screen.getByLabelText('Email'), 'dana@example.com');
    // Required (the owner, 2026-11-03): nothing goes without it.
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText('How did you hear about the club?'),
      'We met at the expo',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(asked.requests).toEqual([
      { name: 'Dana Ruiz', email: 'dana@example.com', note: 'We met at the expo' },
    ]);
    expect(await screen.findByText('Request sent')).toBeInTheDocument();
  });

  // The owner, 2026-12-06: refused joining by a texted code, the request goes
  // with that number and the email is optional.
  it('goes with the number they tried, the email optional', async () => {
    render(
      <MemoryRouter>
        <InviteRequestPanel initialName="Dana Ruiz" phone="(415) 555-0173" />
      </MemoryRouter>,
    );
    expect(screen.getByText('(415) 555-0173')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('How did you hear about the club?'), 'A friend');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(asked.requests).toEqual([
      { name: 'Dana Ruiz', email: '', note: 'A friend', phone: '(415) 555-0173' },
    ]);
    expect(await screen.findByText(/sign in with a text code to/)).toBeInTheDocument();
  });

  // The owner, 2026-12-07: on /request-invite a number can stand in for the email.
  it('goes with a number alone, typed in its own box', async () => {
    open();
    await userEvent.type(screen.getByLabelText('Your name'), 'Dana Ruiz');
    await userEvent.type(screen.getByLabelText('Mobile number'), '4155550173');
    await userEvent.type(screen.getByLabelText('How did you hear about the club?'), 'A friend');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(codes.sent).toEqual([]);
    expect(asked.requests).toEqual([
      { name: 'Dana Ruiz', email: '', note: 'A friend', phone: '(415) 555-0173' },
    ]);
    expect(await screen.findByText(/sign in with a text code to/)).toBeInTheDocument();
  });

  // The owner, 2026-12-07: "Just let them log in with the code sent to them".
  it('sends a member a code instead of a request, and logs them in with it', async () => {
    codes.members = ['sam@example.com'];
    open();
    await userEvent.type(screen.getByLabelText('Your name'), 'Sam');
    await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com');
    await userEvent.type(screen.getByLabelText('How did you hear about the club?'), 'A friend');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('You’re already in')).toBeInTheDocument();
    expect(asked.requests).toEqual([]);
    expect(codes.sent).toEqual(['sam@example.com']);
    await userEvent.type(screen.getByLabelText('Code from the email'), '123456');
    expect(await screen.findByRole('heading', { name: 'Join' })).toBeInTheDocument();
    expect(codes.checked).toEqual(['sam@example.com:123456']);
  });

  // A release reloads the page while they are at their email (2026-12-22):
  // the code's screen came back as the form, and Send again sent another.
  it('keeps a member’s code screen through a reload, and sends no second code', async () => {
    codes.members = ['sam@example.com'];
    const first = open();
    await userEvent.type(screen.getByLabelText('Your name'), 'Sam');
    await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com');
    await userEvent.type(screen.getByLabelText('How did you hear about the club?'), 'A friend');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('You’re already in')).toBeInTheDocument();
    first.unmount();

    open();
    expect(screen.getByText('You’re already in')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Resend email in \d+s$/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    // Gone back to the form, the same address asked again opens the same code.
    await userEvent.type(screen.getByLabelText('Your name'), 'Sam');
    await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com');
    await userEvent.type(screen.getByLabelText('How did you hear about the club?'), 'A friend');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('You’re already in')).toBeInTheDocument();
    expect(codes.sent).toEqual(['sam@example.com']);
    expect(asked.requests).toEqual([]);
  });

  it('starts from an event registration on this device', () => {
    window.localStorage.setItem(
      'sciclub.eventRegistration',
      JSON.stringify({
        eventId: 'e1',
        status: 'going',
        name: 'Dana Ruiz',
        email: 'dana@example.com',
        phone: '',
      }),
    );
    open();
    expect(screen.getByLabelText('Your name')).toHaveValue('Dana Ruiz');
    expect(screen.getByLabelText('Email')).toHaveValue('dana@example.com');
    window.localStorage.removeItem('sciclub.eventRegistration');
  });

  it('says why when the request is refused', async () => {
    asked.error = 'Too many requests today. Try again tomorrow.';
    open();
    await userEvent.type(screen.getByLabelText('Your name'), 'Dana');
    await userEvent.type(screen.getByLabelText('Email'), 'dana@example.com');
    await userEvent.type(screen.getByLabelText('How did you hear about the club?'), 'A friend');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests today.');
    expect(screen.queryByText('Request sent')).toBeNull();
  });
});
