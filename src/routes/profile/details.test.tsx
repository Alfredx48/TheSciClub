import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '@/lib/account';
import { AnnounceProvider } from '@/lib/announce';
import { getSupabase } from '@/lib/supabase';
import type * as DetailsApi from '@/routes/profile/details-api';
import type { MemberDetails } from '@/routes/profile/details-api';
import { choose } from '@/test/combobox';

const account = vi.hoisted(() => ({ current: null as Account | null }));
const api = vi.hoisted(() => ({
  details: null as MemberDetails | null,
  saves: [] as { details: MemberDetails; levelRange: string }[],
  declineSaves: [] as string[][],
  failWith: null as string | null,
  /** What each photograph chosen returns, in turn; saved when the list runs out. */
  photoResults: [] as ({ ok: true; path: string } | { ok: false; error: string })[],
  removeFails: null as string | null,
  photosSaved: [] as File[],
}));

vi.mock('@/lib/account', () => ({ useAccount: () => account.current }));
// Partial. `DECLINABLE_DETAILS`, `detailIsFilled`, `missingDetails` and the
// rest are pure and the page should be running the real ones — and a whole
// module replacement here reported "10 passed" while throwing seven unhandled
// errors, because the page reached for an export the mock did not have. The
// summary line said nothing; only the exit code did.
vi.mock('@/routes/profile/details-api', async (importOriginal) => ({
  ...(await importOriginal<typeof DetailsApi>()),
  loadDetails: () =>
    Promise.resolve(
      api.details
        ? { ok: true as const, details: api.details }
        : { ok: false as const, error: 'Your profile could not be found.' },
    ),
  saveDetails: (_id: string, details: MemberDetails, levelRange: string) => {
    if (api.failWith) return Promise.resolve({ ok: false, error: api.failWith });
    api.saves.push({ details, levelRange });
    return Promise.resolve({ ok: true });
  },
  savePhoto: (_id: string, file: File) => {
    api.photosSaved.push(file);
    return Promise.resolve(
      api.photoResults.shift() ?? { ok: true as const, path: 'u1/profile.jpg' },
    );
  },
  removePhoto: () =>
    Promise.resolve(api.removeFails ? { ok: false, error: api.removeFails } : { ok: true }),
}));

vi.mock('@/components/app-nav', () => ({ AppNav: () => null }));
vi.mock('@/routes/profile/profile-api', () => ({
  loadAnswers: () => Promise.resolve({ ok: true as const, answers: {}, declined: new Set() }),
  saveDeclined: (_id: string, declined: ReadonlySet<string>) => {
    api.declineSaves.push([...declined]);
    return Promise.resolve({ ok: true });
  },
}));

const { default: ProfileDetailsPage } = await import('@/routes/profile/details');

const details = (o: Partial<MemberDetails> = {}): MemberDetails => ({
  displayName: 'Nicole',
  birthDate: '1998-04-02',
  exactLevel: 'C6',
  injuryType: 'quad',
  conditionName: '',
  completeness: 'Incomplete',
  injuryDate: '2016-01-01',
  injuryDatePrecision: 'year',
  city: 'Santa Clara',
  state: 'CA',
  zip: '',
  photoPath: null,
  photoAlt: null,
  showInjuryDate: false,
  showInBrowse: true,
  showOnMap: true,
  declined: [],
  ...o,
});

const photoFile = () => new File(['x'], 'photo.png', { type: 'image/png' });

function choosePhoto(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No photograph input on the page.');
  return input;
}

/** One part of the details, as Your profile opens it (the owner, 2026-11-12). */
function renderDetails(part = 'name') {
  return render(
    <MemoryRouter initialEntries={[`/profile/details?part=${part}`]}>
      <Routes>
        <Route path="/profile/details" element={<ProfileDetailsPage />} />
        <Route path="/profile/answers" element={<p>Your profile page</p>} />
        <Route path="/join" element={<p>Welcome screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  account.current = { status: 'member', userId: 'u1', isAdmin: false, displayName: 'Nicole' };
  api.details = details();
  api.saves = [];
  api.declineSaves = [];
  api.failWith = null;
  api.photoResults = [];
  api.removeFails = null;
  api.photosSaved = [];
});

describe('Your details', () => {
  it('sends a non-member away', async () => {
    account.current = { status: 'signed-out', userId: null, isAdmin: false, displayName: null };
    renderDetails('name');
    expect(await screen.findByText('Welcome screen')).toBeInTheDocument();
  });

  it('loads what onboarding recorded, so a mistake can be seen', async () => {
    const one = renderDetails('name');
    expect(await screen.findByLabelText('Name')).toHaveValue('Nicole');
    one.unmount();
    const two = renderDetails('birthday');
    const birthday = within(await screen.findByRole('group', { name: 'Birthday' }));
    expect(birthday.getByLabelText('Month')).toHaveValue('4');
    expect(birthday.getByLabelText('Day')).toHaveValue('2');
    expect(birthday.getByLabelText('Year')).toHaveValue('1998');
    two.unmount();
    const three = renderDetails('place');
    expect(await screen.findByLabelText('City or town')).toHaveValue('Santa Clara');
    three.unmount();
    renderDetails('injury');
    expect(await screen.findByLabelText('Level of injury')).toHaveValue('C6');
  });

  // The owner, 2026-11-12: one part at a time, as Your profile lists them.
  it('opens only the part asked for, and goes where the profile was left without one', async () => {
    const one = renderDetails('place');
    await screen.findByLabelText('City or town');
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Choose a photo')).not.toBeInTheDocument();
    one.unmount();
    render(
      <MemoryRouter initialEntries={['/profile/details']}>
        <Routes>
          <Route path="/profile/details" element={<ProfileDetailsPage />} />
          <Route path="/profile/next" element={<p>Next step</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Next step')).toBeInTheDocument();
  });

  it('saves a corrected name', async () => {
    renderDetails('name');
    const name = await screen.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Nikki');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(api.saves[0]?.details.displayName).toBe('Nikki');
    });
  });

  it('re-derives the browse range from a changed level, so the two cannot come apart', async () => {
    renderDetails('injury');
    await screen.findByLabelText('Level of injury');
    // A quad's list has no T levels: changing to low para offers them, and
    // clears the C6 that no longer fits.
    await userEvent.click(screen.getByRole('radio', { name: /Low para/ }));
    expect(screen.getByLabelText('Level of injury')).toHaveValue('Select a level');
    await choose('Level of injury', 'T10');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(api.saves[0]?.levelRange).toBe('T7–T12');
    });
    expect(api.saves[0]?.details.injuryType).toBe('low_para');
  });

  it('says that members see an age and not the date', async () => {
    renderDetails('birthday');
    expect(await screen.findByText(/never the date itself/)).toBeInTheDocument();
  });

  // Somebody who said "2016" is shown 2016, and saving something else on the
  // page does not turn it into a January 1st they never gave.
  it('keeps a year-only injury date to the year', async () => {
    renderDetails('injury');
    const injury = within(await screen.findByRole('group', { name: 'When were you injured?' }));
    expect(injury.getByLabelText('Year')).toHaveValue('2016');
    expect(injury.getByLabelText('Month')).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(api.saves[0]?.details.injuryDatePrecision).toBe('year');
    });
    expect(api.saves[0]?.details.injuryDate).toBe('2016-01-01');
  });

  it('records a month added to the injury date as exactly that much', async () => {
    renderDetails('injury');
    const injury = within(await screen.findByRole('group', { name: 'When were you injured?' }));
    await userEvent.type(injury.getByLabelText('Month'), 'March');
    expect(screen.getByText('March 2016')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(api.saves[0]?.details.injuryDate).toBe('2016-03-01');
    });
    expect(api.saves[0]?.details.injuryDatePrecision).toBe('month');
  });

  it('records no injury date once the boxes are cleared', async () => {
    renderDetails('injury');
    const injury = within(await screen.findByRole('group', { name: 'When were you injured?' }));
    await userEvent.clear(injury.getByLabelText('Year'));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(api.saves[0]?.details.injuryDate).toBeNull();
    });
    expect(api.saves[0]?.details.injuryDatePrecision).toBeNull();
  });

  // Saving half a year would either keep the old date under a new one on
  // screen or wipe it; neither was asked for.
  it('holds Save while the injury year is half typed, and says what is missing', async () => {
    renderDetails('injury');
    const injury = within(await screen.findByRole('group', { name: 'When were you injured?' }));
    await userEvent.clear(injury.getByLabelText('Year'));
    await userEvent.type(injury.getByLabelText('Year'), '20');
    expect(screen.getByText('Add the year, in four digits.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  // Mid-typing is not a mistake, so it is said quietly, not as an alert about
  // the club being 18+.
  it('holds Save while the birthday is half typed, without calling it under-age', async () => {
    renderDetails('birthday');
    const birthday = within(await screen.findByRole('group', { name: 'Birthday' }));
    await userEvent.clear(birthday.getByLabelText('Year'));
    await userEvent.type(birthday.getByLabelText('Year'), '19');
    expect(screen.getByText(/Add the month, day and year/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  // Month, day, year, as the birthday and onboarding ask it.
  it('runs the injury date month, day, year', async () => {
    renderDetails('injury');
    const injury = within(await screen.findByRole('group', { name: 'When were you injured?' }));
    await userEvent.clear(injury.getByLabelText('Year'));
    await userEvent.type(injury.getByLabelText('Month'), '06');
    expect(injury.getByLabelText('Day')).toHaveFocus();
    await userEvent.keyboard('14');
    expect(injury.getByLabelText('Year')).toHaveFocus();
    await userEvent.keyboard('2013');
    expect(screen.getByText('June 14, 2013')).toBeInTheDocument();
  });

  it('moves a year typed into the injury Month across to Year', async () => {
    renderDetails('injury');
    const injury = within(await screen.findByRole('group', { name: 'When were you injured?' }));
    await userEvent.clear(injury.getByLabelText('Year'));
    await userEvent.type(injury.getByLabelText('Month'), '2013');
    expect(injury.getByLabelText('Month')).toHaveValue('');
    expect(injury.getByLabelText('Year')).toHaveValue('2013');
    expect(injury.getByLabelText('Year')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  // Somebody correcting the start of a box is not done with it.
  it('stays put while a box is edited in the middle', async () => {
    renderDetails('birthday');
    const birthday = within(await screen.findByRole('group', { name: 'Birthday' }));
    const day = birthday.getByLabelText('Day');
    await userEvent.type(day, '1', { initialSelectionStart: 0, initialSelectionEnd: 0 });
    expect(day).toHaveValue('12');
    expect(day).toHaveFocus();
  });

  it('still refuses a corrected birthday under 18', async () => {
    renderDetails('birthday');
    const birthday = within(await screen.findByRole('group', { name: 'Birthday' }));
    await userEvent.clear(birthday.getByLabelText('Year'));
    await userEvent.type(birthday.getByLabelText('Year'), String(new Date().getFullYear() - 10));
    expect(await screen.findByRole('alert')).toHaveTextContent(/The club is 18\+/);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('does not carry the deck switch, which lives on Me', async () => {
    // It was here first, four fields down and behind a Save — which is where
    // it was mistaken for part of onboarding. Being findable is a switch, not
    // a form field, so it moved to Me and this page does not offer it twice.
    renderDetails('name');
    await screen.findByLabelText('Name');
    expect(screen.queryByText(/visible to other members/i)).not.toBeInTheDocument();
  });

  it('surfaces a save failure rather than claiming it saved', async () => {
    api.failWith = 'permission denied';
    renderDetails('name');
    await screen.findByLabelText('Name');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('permission denied')).toBeInTheDocument();
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument();
  });

  // Leaving the page is silent to somebody who cannot see it change, and the
  // page that said it is gone by the time it is read, so the region is above
  // the routes (src/lib/announce.tsx).
  // Home's card opens one part with only=1: Save, then back.
  it('says the details are saved, and is still saying it on Your profile', async () => {
    render(
      <AnnounceProvider>
        <MemoryRouter initialEntries={['/profile/details?part=name&only=1']}>
          <Routes>
            <Route path="/profile/details" element={<ProfileDetailsPage />} />
            <Route path="/profile/answers" element={<p>Your profile page</p>} />
          </Routes>
        </MemoryRouter>
      </AnnounceProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Your profile page')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Saved.');
    });
  });

  // The owner, 2026-11-14: Change goes on through each one, as the questions do.
  it('goes on to the next part once it has saved', async () => {
    renderDetails('name');
    await screen.findByLabelText('Name');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Birthday' })).toBeInTheDocument();
  });

  it('says why a photograph was refused', async () => {
    api.photoResults = [{ ok: false, error: 'The photograph was not saved. Too large.' }];
    const { container } = renderDetails('photo');
    await screen.findByLabelText(/Choose a photo|Change your photo/);
    await userEvent.upload(choosePhoto(container), photoFile());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The photograph was not saved. Too large.',
    );
  });

  // Since 20260930040000 the photos bucket refuses a file, where before it
  // took anything. The refusal stayed on screen under the photograph that
  // replaced it, saying "not saved" about a photograph that was.
  it('takes a refusal away once a photograph saves', async () => {
    api.photoResults = [{ ok: false, error: 'The photograph was not saved. Too large.' }];
    const { container } = renderDetails('photo');
    await screen.findByLabelText(/Choose a photo|Change your photo/);
    await userEvent.upload(choosePhoto(container), photoFile());
    await screen.findByRole('alert');
    await userEvent.upload(choosePhoto(container), photoFile());
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('names the photo control for what it does', async () => {
    renderDetails('photo');
    expect(await screen.findByLabelText('Choose a photo')).toHaveAttribute('type', 'file');
  });

  it('removes the photo', async () => {
    api.details = details({ photoPath: 'u1/profile.jpg' });
    renderDetails('photo');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    });
  });

  it('keeps the photo, and says so, when removing it fails', async () => {
    api.details = details({ photoPath: 'u1/profile.jpg' });
    api.removeFails = 'The photograph was not removed.';
    renderDetails('photo');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('The photograph was not removed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  describe('describing the photo', () => {
    it('is not asked without a photo to describe', async () => {
      renderDetails('photo');
      await screen.findByLabelText(/Choose a photo|Change your photo/);
      expect(screen.queryByLabelText('Describe your photo')).not.toBeInTheDocument();
    });

    it('saves what the member wrote, with a hint that says who it is for', async () => {
      api.details = details({ photoPath: 'u1/profile.jpg' });
      renderDetails('photo');
      const field = await screen.findByLabelText('Describe your photo');
      expect(field).toHaveAccessibleDescription(/members who use a screen reader/);
      await userEvent.type(field, 'Me at Ocean Beach');
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await waitFor(() => {
        expect(api.saves[0]?.details.photoAlt).toBe('Me at Ocean Beach');
      });
    });

    // A description belongs to one picture.
    it('empties when a new photo replaces the one it described', async () => {
      api.details = details({ photoPath: 'u1/profile.jpg', photoAlt: 'Me at Ocean Beach' });
      const { container } = renderDetails('photo');
      expect(await screen.findByLabelText('Describe your photo')).toHaveValue('Me at Ocean Beach');
      await userEvent.upload(choosePhoto(container), photoFile());
      await waitFor(() => {
        expect(screen.getByLabelText('Describe your photo')).toHaveValue('');
      });
    });
  });

  it('stays on the page when saving fails, so the field is still there', async () => {
    api.failWith = 'permission denied';
    renderDetails('name');
    await screen.findByLabelText('Name');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('permission denied');
    expect(screen.queryByText('Your profile page')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });
});

describe('declining a detail', () => {
  it('offers Rather not say on the five the ring counts, and on nothing else', async () => {
    // Five: photo, level, when injured, state, city. Not the name, not the
    // birthday — the database refuses a decline for either, so offering one
    // would be offering a button it would answer with a constraint violation.
    const counts: Record<string, number> = {};
    for (const [part, field] of [
      ['photo', 'Choose a photo'],
      ['name', 'Name'],
      ['birthday', 'Month'],
      ['injury', 'Level of injury'],
      ['place', 'City or town'],
    ] as const) {
      const view = renderDetails(part);
      await screen.findAllByLabelText(field);
      counts[part] = screen.queryAllByRole('button', { name: /Rather not say/ }).length;
      view.unmount();
    }
    expect(counts).toEqual({ photo: 1, name: 0, birthday: 0, injury: 2, place: 2 });
  });

  it('records the decline on the tap, not on Save', async () => {
    render(
      <MemoryRouter initialEntries={['/profile/details?part=place']}>
        <Routes>
          <Route path="/profile/details" element={<ProfileDetailsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByLabelText('City or town');
    const buttons = screen.getAllByRole('button', { name: /Rather not say/ });
    // The last of the five is the city, which is the last field on the form.
    const city = buttons[buttons.length - 1];
    if (!city) throw new Error('no decline button');
    await userEvent.click(city);
    await waitFor(() => {
      expect(api.declineSaves).toEqual([['city']]);
    });
    expect(api.saves).toEqual([]);
  });

  // The Field comment promised this before anything did it: a field holding
  // "San Jose" beside a lit "Rather not say" is the app contradicting itself
  // about what it was told.
  it('lifts the decline when the field is filled in', async () => {
    api.details = details({ city: null, declined: ['city'] });
    render(
      <MemoryRouter initialEntries={['/profile/details?part=place']}>
        <Routes>
          <Route path="/profile/details" element={<ProfileDetailsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const city = await screen.findByLabelText('City or town');
    await userEvent.type(city, 'Aptos');
    await waitFor(() => {
      expect(api.declineSaves).toEqual([[]]);
    });
  });
});

// The owner, 2026-10-22: offered to a Google account, saved only when chosen.
describe("Your details: the member's Google photo", () => {
  const AVATAR = 'https://lh3.googleusercontent.com/a/ACg8ocKnicole=s96-c';
  let fetched: string[] = [];

  function sessionWith(provider: string) {
    vi.spyOn(getSupabase().auth, 'getSession').mockResolvedValue({
      data: {
        session: {
          user: { identities: [{ provider, identity_data: { avatar_url: AVATAR } }] },
        },
      },
      error: null,
    } as never);
  }

  beforeEach(() => {
    fetched = [];
    URL.createObjectURL = () => 'blob:google';
    URL.revokeObjectURL = () => undefined;
    // Google's host only; anything else is refused, as everywhere in tests.
    vi.stubGlobal('fetch', (url: string) => {
      fetched.push(url);
      if (!url.startsWith('https://lh3.googleusercontent.com/')) {
        return Promise.reject(new Error(`Tests must not use the network: ${url}`));
      }
      return Promise.resolve(
        new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } }),
      );
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('saves it through the same path as an upload, then asks for a description', async () => {
    sessionWith('google');
    renderDetails('photo');
    await userEvent.click(await screen.findByRole('button', { name: 'Use my Google photo' }));
    await waitFor(() => {
      expect(api.photosSaved.map((file) => file.name)).toEqual(['google-photo.png']);
    });
    expect(fetched.filter((url) => url.includes('google'))).toEqual([
      'https://lh3.googleusercontent.com/a/ACg8ocKnicole=s800-c',
    ]);
    expect(await screen.findByLabelText('Describe your photo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use my Google photo' })).toBeNull();
  });

  it('saves nothing until it is chosen', async () => {
    sessionWith('google');
    renderDetails('photo');
    await screen.findByRole('button', { name: 'Use my Google photo' });
    expect(api.photosSaved).toEqual([]);
  });

  it('offers nothing to an Apple account', async () => {
    sessionWith('apple');
    renderDetails('photo');
    await screen.findByLabelText(/Choose a photo|Change your photo/);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Use my Google photo' })).toBeNull();
    expect(fetched).toEqual([]);
  });
});
