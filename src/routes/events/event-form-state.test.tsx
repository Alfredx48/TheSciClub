import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useImperativeHandle } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as RichEditorModule from '@/routes/chat/rich-editor';
import { choose } from '@/test/combobox';
import { makeEvent, makeOrganization } from '@/test/factory';
import type { ClubEvent } from '@/types/domain';

const organizations = [
  makeOrganization({ id: 'borp', name: 'BORP', city: 'Berkeley', state: 'CA' }),
  makeOrganization({ id: 'hf', name: 'High Fives', city: 'Truckee', state: 'NV' }),
  makeOrganization({ id: 'far', name: 'Faraway Rugby', city: 'Bend', state: 'OR' }),
];
vi.mock('@/lib/account', () => ({
  useAccount: () => ({ status: 'member', userId: 'u1', isAdmin: true, displayName: 'A' }),
}));
vi.mock('@/lib/organization-representatives', () => ({
  useMyOrganizations: () => ({ ids: new Set(), loading: false }),
}));
// Theirs are listed; the rest are a search (the owner, 2026-11-05).
vi.mock('@/lib/organization-members', () => ({ useMemberOrganizations: () => ['borp', 'hf'] }));
vi.mock('@/lib/organizations', () => ({
  useOrganizations: () => ({
    organizations,
    byId: new Map(organizations.map((o) => [o.id, o])),
    loading: false,
    error: null,
  }),
}));
const shown = vi.hoisted(() => ({ events: [] as ClubEvent[] }));
vi.mock('@/lib/events', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEvents: () => ({ events: shown.events, loading: false, error: null }),
}));
vi.mock('@/lib/event-audience', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchEventVisibility: () => Promise.resolve({ ok: true, value: null }),
}));
// jsdom cannot type into TipTap's contenteditable: About it's and Accessibility's editor stands
// in as a text box with the same label and value (as in topic-page.test.tsx).
vi.mock('@/routes/chat/rich-editor', async (importOriginal) => ({
  ...(await importOriginal<typeof RichEditorModule>()),
  RichEditor: ({
    value,
    onChange,
    label,
    ref,
  }: Parameters<typeof RichEditorModule.RichEditor>[0]) => {
    useImperativeHandle(ref, () => ({
      focus: () => undefined,
      format: () => undefined,
      link: () => undefined,
      insertPhotos: () => undefined,
    }));
    return (
      <textarea
        aria-label={label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  },
}));
vi.mock('@/lib/photos', () => ({ usePhotoUrl: () => null, usePhotoUrls: () => new Map() }));
vi.mock('@/lib/address-suggestions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  suggestAddresses: () =>
    Promise.resolve([
      {
        key: 'w1',
        name: 'Lakeside Park',
        street: '666 Bellevue Avenue',
        city: 'Bend',
        state: 'OR',
        postalCode: '97701',
        line: '666 Bellevue Avenue, Bend, OR 97701',
      },
    ]),
}));

const { default: EventFormPage } = await import('@/routes/events/event-form');

function renderForm(path = '/events/new') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/events/new" element={<EventFormPage />} />
        <Route path="/events/:id/edit" element={<EventFormPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it('restores a new event with its restricted audience until the draft is discarded', async () => {
  const user = userEvent.setup();
  const first = renderForm();
  await user.type(screen.getByLabelText('What is it called?'), 'Quiet meetup');
  await user.type(screen.getByLabelText('Accessibility (optional)'), 'Step-free entrance');
  await user.click(screen.getByRole('radio', { name: /Invite only/ }));
  first.unmount();
  sessionStorage.clear();

  const second = renderForm();
  expect(screen.getByLabelText('What is it called?')).toHaveValue('Quiet meetup');
  expect(screen.getByLabelText('Accessibility (optional)')).toHaveValue('Step-free entrance');
  expect(screen.getByRole('radio', { name: /Invite only/ })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Discard draft' }));
  second.unmount();

  renderForm();
  expect(screen.getByLabelText('What is it called?')).toHaveValue('');
  expect(screen.getByRole('radio', { name: /Everyone in the club/ })).toBeChecked();
});

/** Chooses the host from the search-and-list box. */
async function pickHost(name: string) {
  await userEvent.click(screen.getByRole('combobox', { name: 'Who is hosting it?' }));
  await userEvent.click(screen.getByRole('option', { name: new RegExp(`^${name}`) }));
}

describe("an event's state on its form", () => {
  it("follows the host's state until somebody chooses one", async () => {
    renderForm();
    await screen.findByLabelText('Who is hosting it?');
    const state = screen.getByLabelText('State');
    await pickHost('BORP');
    expect(state).toHaveValue('California');
    await pickHost('High Fives');
    expect(state).toHaveValue('Nevada');
    await choose('State', /^Oregon/);
    await pickHost('BORP');
    expect(state).toHaveValue('Oregon');
  });

  it('fills Where, City, ZIP code and State from a picked address, and the host no longer moves the state', async () => {
    renderForm();
    await screen.findByLabelText('Who is hosting it?');
    await pickHost('BORP');
    const where = screen.getByRole('combobox', { name: 'Where' });
    await userEvent.type(where, '666 Bell');
    await userEvent.click(await screen.findByRole('option', { name: /Lakeside Park/ }));
    expect(where).toHaveValue('Lakeside Park, 666 Bellevue Avenue');
    expect(screen.getByLabelText('City (optional)')).toHaveValue('Bend');
    expect(screen.getByLabelText('ZIP code (optional)')).toHaveValue('97701');
    expect(screen.getByLabelText('State')).toHaveValue('Oregon');
    await pickHost('High Fives');
    expect(screen.getByLabelText('State')).toHaveValue('Oregon');
  });

  it('fills the same from a pasted Google Maps link, however long, and keeps what is there when it cannot be read', async () => {
    renderForm();
    const where = await screen.findByRole('combobox', { name: 'Where' });
    await userEvent.click(where);
    const long = 'https://www.google.com/maps/place/Bend+Park,+1+Main+St,+Bend,+OR+97701';
    await userEvent.paste(`${long}/data=${'!1m1'.repeat(100)}`);
    expect(await screen.findByText(/Filled in from Google Maps/)).toBeVisible();
    expect(where).toHaveValue('Bend Park, 1 Main St');
    expect(screen.getByLabelText('City (optional)')).toHaveValue('Bend');
    expect(screen.getByLabelText('ZIP code (optional)')).toHaveValue('97701');
    expect(screen.getByLabelText('State')).toHaveValue('Oregon');

    await userEvent.paste('https://www.google.com/maps/@44.05,-121.3,15z');
    expect(await screen.findByText(/could not be read/)).toBeVisible();
    expect(where).toHaveValue('Bend Park, 1 Main St');
  });

  // The owner, 2026-11-28: am and pm are buttons, not typed.
  it('adds the am or pm pressed, and gives an end left without one the start’s afternoon', async () => {
    renderForm();
    const start = await screen.findByLabelText('Starts');
    await userEvent.type(start, '6:30');
    const startHalves = screen.getByRole('group', { name: 'Starts: am or pm' });
    await userEvent.click(within(startHalves).getByRole('button', { name: 'pm' }));
    expect(start).toHaveValue('6:30 pm');
    expect(within(startHalves).getByRole('button', { name: 'pm' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const end = screen.getByLabelText('Ends (optional)');
    await userEvent.type(end, '8');
    await userEvent.tab();
    expect(end).toHaveValue('8 pm');
  });

  it('remembers the state chosen from a city suggestion when the draft is reopened', async () => {
    const user = userEvent.setup();
    const first = renderForm();
    await user.type(screen.getByRole('combobox', { name: 'City (optional)' }), 'Ben');
    await user.click(await screen.findByRole('option', { name: /Bend, OR/ }));
    first.unmount();

    renderForm();
    await screen.findByLabelText('Who is hosting it?');
    await pickHost('BORP');
    expect(screen.getByLabelText('City (optional)')).toHaveValue('Bend');
    expect(screen.getByLabelText('State')).toHaveValue('Oregon');
  });

  // The owner, 2026-11-28: an administrator chooses from every organization.
  it('lists every organization for an administrator, and narrows them by search', async () => {
    renderForm();
    const host = await screen.findByRole('combobox', { name: 'Who is hosting it?' });
    await userEvent.click(host);
    expect(screen.getByRole('option', { name: /^Faraway Rugby/ })).toBeInTheDocument();
    await userEvent.type(host, 'bend');
    expect(screen.queryByRole('option', { name: /^BORP/ })).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: /^Faraway Rugby/ }));
    expect(host).toHaveValue('Faraway Rugby');
    expect(screen.getByLabelText('State')).toHaveValue('Oregon');
  });

  // The owner, 2026-11-06: a video call link, only where there is a call.
  it('asks for a video call link only for an online or hybrid event', async () => {
    renderForm();
    await screen.findByLabelText('Who is hosting it?');
    expect(screen.queryByLabelText('Video call link (optional)')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Online' }));
    expect(screen.getByLabelText('Video call link (optional)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hybrid' }));
    expect(screen.getByLabelText('Video call link (optional)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'In person' }));
    expect(screen.queryByLabelText('Video call link (optional)')).toBeNull();
  });

  // The owner, 2026-11-06: changing a one-off, it can be made to repeat.
  it('offers Repeats when changing a one-off that has not started, and not a date of a series', async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
    shown.events = [
      makeEvent({ id: 'once', startTime: soon, seriesId: null, handAdded: true }),
      makeEvent({ id: 'dated', startTime: soon, seriesId: 's1', handAdded: true }),
      makeEvent({
        id: 'gone',
        startTime: '2026-01-05T17:00:00.000Z',
        seriesId: null,
        handAdded: true,
      }),
    ];
    renderForm('/events/once/edit');
    expect(await screen.findByLabelText('Repeats')).toBeInTheDocument();
  });

  it('offers no Repeats for a date of a series', async () => {
    renderForm('/events/dated/edit');
    await screen.findByLabelText('Who is hosting it?');
    expect(screen.queryByLabelText('Repeats')).toBeNull();
  });

  it('offers no Repeats for an event that has started', async () => {
    renderForm('/events/gone/edit');
    await screen.findByLabelText('Who is hosting it?');
    expect(screen.queryByLabelText('Repeats')).toBeNull();
  });
});
