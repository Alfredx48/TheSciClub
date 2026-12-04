import { describe, expect, it } from 'vitest';
import { inlinePhotoPath, withoutUnknownInlinePhotos } from '@/lib/event-inline-photos';

describe('pictures in an event’s words', () => {
  const photos = [
    { path: 'events/e1/aaa.jpg', alt: '' },
    { path: 'events/e1/bbb.png', alt: '', inline: true },
  ];

  it('draws only one of the event’s own inline pictures for a name', () => {
    expect(inlinePhotoPath('photo:bbb', photos)).toBe('events/e1/bbb.png');
    // In the row under the cover, not in the words.
    expect(inlinePhotoPath('photo:aaa', photos)).toBeUndefined();
    // Another event's picture, or a path written into the words by hand.
    expect(inlinePhotoPath('photo:ccc', photos)).toBeUndefined();
    expect(inlinePhotoPath('events/e2/bbb.png', photos)).toBeUndefined();
  });

  it('saves the words without a picture whose file did not come back', () => {
    const text =
      'Step-free entrance.\n\n![Photo](photo:gone)\n\n![Photo](photo:bbb)\n\nRamp on the left.';
    expect(withoutUnknownInlinePhotos(text, new Set(['bbb']))).toBe(
      'Step-free entrance.\n\n![Photo](photo:bbb)\n\nRamp on the left.',
    );
  });
});
