import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earnedWheelies,
  ownRowRead,
  resetWheelieToast,
  useEarnedWheelies,
} from '@/lib/wheelie-toast';

function shown() {
  return renderHook(() => useEarnedWheelies()).result.current;
}

describe('Wheelie points told as they are earned', () => {
  beforeEach(() => {
    resetWheelieToast();
  });

  it('tells parts of the profile filled since the last read, 10 each, as the ledger counts them', () => {
    // The first read after opening the app tells nothing: those were earned before.
    ownRowRead({ id: 'm1', city: 'Oakland', bio: '  ', languages: [] });
    expect(shown()).toBeNull();

    // A bio, a language, and a no (a yes or no is an answer either way); blank words are not.
    ownRowRead({
      id: 'm1',
      city: 'Oakland',
      bio: 'Hello',
      languages: ['English'],
      has_children: false,
      field_of_work: ' ',
    });
    expect(shown()).toMatchObject({ points: 30, why: 'for adding to your profile' });

    // Read again unchanged: nothing more.
    resetWheelieToast();
    ownRowRead({ id: 'm1', city: 'Oakland' });
    ownRowRead({ id: 'm1', city: 'Oakland' });
    expect(shown()).toBeNull();

    // Another account on this device starts over rather than earning the difference.
    ownRowRead({ id: 'm2', city: 'Fresno', state: 'CA', photo_path: 'a.jpg' });
    expect(shown()).toBeNull();
  });

  it('adds a second earning to the one still up', () => {
    earnedWheelies(5, 'for replying');
    earnedWheelies(5, 'for replying');
    expect(shown()).toMatchObject({ points: 10, why: 'for replying' });
    earnedWheelies(30, 'for saying you’re going');
    expect(shown()).toMatchObject({ points: 40, why: 'for taking part' });
  });
});
