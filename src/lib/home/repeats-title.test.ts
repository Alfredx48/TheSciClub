import { expect, it } from 'vitest';
import { repeatsTitle } from '@/lib/home/repeats-title';

it('leaves a post’s words out only when they begin by saying the title again', () => {
  const pasted =
    'Slide 1 (Cover):\n\n**Headline:** 5 Small Things That Help\nSubtitle: Tips for town';
  const title =
    '5 Tips Slide 1 (Cover): • Headline: 5 Small Things That Help • Subtitle: Tips for tow';
  expect(repeatsTitle(title, pasted)).toBe(true);
  expect(repeatsTitle('Happy Holidays', 'Happy Holidays!')).toBe(true);
  // The same start, then more to say: kept.
  expect(repeatsTitle('Happy Holidays', 'Happy Holidays from all of us')).toBe(false);
  expect(repeatsTitle('New cushion', 'Four hours sitting and no marks.')).toBe(false);
  // Part of a word is not the word, and a post with no words repeats nothing.
  expect(repeatsTitle('Cushions compared', 'Cushion')).toBe(false);
  expect(repeatsTitle('New cushion', '')).toBe(false);
});
