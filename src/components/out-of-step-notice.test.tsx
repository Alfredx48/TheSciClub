import { Capacitor } from '@capacitor/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutOfStepNotice, PLAY_STORE_URL, WEBSITE_URL } from '@/components/out-of-step-notice';
import { APP_STORE_URL } from '@/lib/app-update';
import { describeError, UPDATING_FAILURE } from '@/lib/describe-error';
import { resetOutOfStep } from '@/lib/out-of-step';

const native = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/standalone', async (original) => ({
  ...(await original<object>()),
  isNative: () => native.on,
}));

const appStore = vi.hoisted(() => ({ nothingNewer: false }));
vi.mock('@/lib/app-update', async (original) => ({
  ...(await original<object>()),
  nothingNewerInStore: () => Promise.resolve(appStore.nothingNewer),
}));

afterEach(() => {
  appStore.nothingNewer = false;
  resetOutOfStep();
  native.on = false;
  vi.restoreAllMocks();
});

function outOfStep() {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let said = '';
  act(() => {
    said = describeError({ code: '42P01', message: 'relation "public.rooms" does not exist' });
  });
  return said;
}

// The owner, 2026-12-09: "We should throw at least a pop up with the link to
// the website and to update the app … In case we make db changes that are
// not backwards compatible."
describe('a database this copy of the app does not match', () => {
  it('in the iPhone app: update from the App Store, or open the website', () => {
    native.on = true;
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    render(<OutOfStepNotice />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(outOfStep()).toBe(UPDATING_FAILURE);
    expect(screen.getByRole('alertdialog', { name: 'This app needs an update' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Update from the App Store' }).getAttribute('href'),
    ).toBe(APP_STORE_URL);
    expect(screen.getByRole('button', { name: 'Open www.thesciclub.com' })).toBeTruthy();
    expect(WEBSITE_URL).toBe('https://www.thesciclub.com');
  });

  it('in an iPhone app that is already the newest: the website, not an update', async () => {
    native.on = true;
    appStore.nothingNewer = true;
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    render(<OutOfStepNotice />);
    outOfStep();
    expect(await screen.findByRole('alertdialog', { name: 'Something didn’t load' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /App Store/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open www.thesciclub.com' })).toBeTruthy();
  });

  it('in the Android app: the Play Store', () => {
    native.on = true;
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    render(<OutOfStepNotice />);
    outOfStep();
    expect(
      screen.getByRole('link', { name: 'Update from the Play Store' }).getAttribute('href'),
    ).toBe(PLAY_STORE_URL);
  });

  it('on the website: reload for the newest version', () => {
    render(<OutOfStepNotice />);
    outOfStep();
    expect(screen.getByRole('alertdialog', { name: 'The club has been updated' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /App Store/ })).toBeNull();
  });

  it('Not now puts it away for the rest of the visit', () => {
    render(<OutOfStepNotice />);
    outOfStep();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    outOfStep();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('a refusal or a failed connection does not raise it', () => {
    render(<OutOfStepNotice />);
    act(() => {
      describeError({ code: '42501', message: 'new row violates row-level security policy' });
      describeError({ message: 'Failed to fetch' });
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
