import { expect, it } from 'vitest';
import { previewOf } from './preview';

// A link to the wiki showed nothing in Messenger (2026-12-29).
it('has a picture for every link: its own where that is wide enough, else the front page’s', () => {
  const front = previewOf('', () => undefined);
  expect(front.src).toBe('/preview/front.jpg');
  expect(previewOf('sport=cycling', () => [906, 567]).src).toBe('/photos/cycling.webp');
  expect(previewOf('sport=cycling', () => [300, 200])).toEqual(front);
  expect(previewOf('sport=cycling', () => [700, 1000])).toEqual(front);
  expect(previewOf('grants=', () => [906, 567])).toEqual(front);
});
