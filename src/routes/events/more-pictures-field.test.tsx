import { render, screen } from '@testing-library/react';
import { act, useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { MorePhotoChange } from '@/lib/events';
import type { PhotoTarget } from '@/lib/paste-photos';

/**
 * Pictures pasted into an event's Accessibility box join its More pictures (the owner,
 * 2026-12-04), through the field's own checks: only as many as still fit.
 */

vi.mock('@/lib/photos', () => ({
  usePhotoUrl: (path: string | null) => (path ? `https://signed.example/${path}` : null),
}));

const { MorePicturesField } = await import('@/routes/events/more-pictures-field');

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

let target: PhotoTarget | null = null;
let last: MorePhotoChange[] = [];

function Harness({ max }: { max: number }) {
  const [value, setValue] = useState<MorePhotoChange[]>([]);
  return (
    <MorePicturesField
      ref={(handle) => {
        target = handle;
      }}
      max={max}
      value={value}
      onChange={(next) => {
        last = next;
        setValue(next);
      }}
      labelClassName=""
      hintClassName=""
      fieldClassName=""
    />
  );
}

const picture = (name: string) => new File([new Uint8Array(10)], name, { type: 'image/png' });

describe('More pictures', () => {
  it('takes pasted pictures only while they fit, and says so when they do not', () => {
    render(<Harness max={2} />);
    act(() => {
      target?.add([picture('a.png'), picture('b.png'), picture('c.png')]);
    });
    expect(last.map((item) => (item.kind === 'new' ? item.file.name : ''))).toEqual([
      'a.png',
      'b.png',
    ]);
    expect(screen.getByText('Only the photos that fit were added.')).toBeInTheDocument();
    act(() => {
      target?.add([picture('d.png')]);
    });
    expect(last).toHaveLength(2);
    expect(screen.getByText(/It takes up to 2 pictures/)).toBeInTheDocument();
  });
});
