import { beforeEach, describe, expect, it, vi } from 'vitest';
import { savePhoto } from '@/routes/profile/details-api';

/** A new photograph is a new file, so a reported one is never overwritten. */
const db = vi.hoisted(() => ({
  uploads: [] as string[],
  removed: [] as string[][],
  updates: [] as Record<string, unknown>[],
  existing: ['profile.webp', 'profile.jpg'],
  updateError: null as { message: string } | null,
}));

vi.mock('@/lib/image', () => ({
  preparePhoto: () =>
    Promise.resolve({ blob: new Blob(['x'], { type: 'image/webp' }), ext: 'webp' }),
  prepareThumb: () => Promise.resolve(new Blob(['t'], { type: 'image/webp' })),
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    storage: {
      from: () => ({
        upload: (path: string) => {
          db.uploads.push(path);
          return Promise.resolve({ error: null });
        },
        list: () =>
          Promise.resolve({
            data: [...db.existing, ...db.uploads.map((p) => p.split('/')[1] ?? '')].map((name) => ({
              name,
            })),
            error: null,
          }),
        remove: (paths: string[]) => {
          db.removed.push(paths);
          return Promise.resolve({ error: null });
        },
      }),
    },
    from: () => ({
      update: (values: Record<string, unknown>) => {
        db.updates.push(values);
        return { eq: () => Promise.resolve({ error: db.updateError }) };
      },
    }),
  }),
}));

beforeEach(() => {
  db.uploads = [];
  db.removed = [];
  db.updates = [];
  db.updateError = null;
});

describe('savePhoto', () => {
  it('uploads under a fresh name each time, never onto profile.<ext>', async () => {
    const file = new File(['x'], 'me.png', { type: 'image/png' });
    const first = await savePhoto('u1', file);
    const second = await savePhoto('u1', file);
    // Each photograph with its small and its tiny copy beside it.
    const photos = db.uploads.filter(
      (path) => !path.includes('.thumb.') && !path.includes('.tiny.'),
    );
    expect(photos).toHaveLength(2);
    for (const path of photos) expect(path).toMatch(/^u1\/profile-[0-9a-f]{8}\.webp$/);
    expect(db.uploads.filter((path) => path.includes('.thumb.'))).toEqual(
      photos.map((path) => path.replace('.webp', '.thumb.webp')),
    );
    expect(db.uploads.filter((path) => path.includes('.tiny.'))).toEqual(
      photos.map((path) => path.replace('.webp', '.tiny.webp')),
    );
    expect(photos[0]).not.toBe(photos[1]);
    expect(first).toEqual({ ok: true, path: photos[0] });
    expect(second).toEqual({ ok: true, path: photos[1] });
    expect(db.updates[0]).toEqual({ photo_path: photos[0], photo_alt: null });
  });

  it('clears the other files in the folder, and keeps the new one', async () => {
    await savePhoto('u1', new File(['x'], 'me.png', { type: 'image/png' }));
    expect(db.removed).toEqual([['u1/profile.webp', 'u1/profile.jpg']]);
    for (const kept of db.uploads) expect(db.removed.flat()).not.toContain(kept);
  });

  it('keeps the old file when the row is not moved to the new one', async () => {
    db.updateError = { message: 'TypeError: Failed to fetch' };
    const result = await savePhoto('u1', new File(['x'], 'me.png', { type: 'image/png' }));
    expect(result.ok).toBe(false);
    // The row still names the old photograph, so it must still be there.
    expect(db.removed).toEqual([]);
  });
});
