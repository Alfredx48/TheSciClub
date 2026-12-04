import type { EventPhoto } from '@/lib/events';
import { photoPaths } from '@/lib/markdown';

/**
 * Pictures in an event's words (20261204210000, the owner, 2026-12-04: "make both the details
 * and accessibility rich text boxes that allow for inline pictures to be pasted in").
 *
 * The words name a picture as a line `![Photo](photo:<id>)`. The picture is one of the event's
 * more_photos marked `inline`, filed as events/<event>/<id>.<ext>, so the name is chosen when it
 * is pasted, before the event or the file exists, and the words never change once it is saved.
 * Only one of the event's own pictures is ever drawn for a name: any other line draws nothing.
 */

const PREFIX = 'photo:';

/** The words' name for a picture with this id. */
export function inlinePhotoRef(id: string): string {
  return `${PREFIX}${id}`;
}

/** A stored picture's id: its file's name without the extension. */
export function inlinePhotoId(path: string): string {
  return (path.split('/').pop() ?? '').replace(/\.[^.]*$/, '');
}

/** The pictures named in these words, in order, each once. */
export function inlinePhotoRefs(...texts: string[]): string[] {
  const refs = texts.flatMap((text) => photoPaths(text)).filter((ref) => ref.startsWith(PREFIX));
  return [...new Set(refs)];
}

/** The ids the words name. */
export function inlinePhotoIds(...texts: string[]): Set<string> {
  return new Set(inlinePhotoRefs(...texts).map((ref) => ref.slice(PREFIX.length)));
}

/** The stored path a name in the words stands for: one of the event's inline pictures, or none. */
export function inlinePhotoPath(ref: string, photos: readonly EventPhoto[]): string | undefined {
  if (!ref.startsWith(PREFIX)) return undefined;
  const id = ref.slice(PREFIX.length);
  return photos.find((photo) => photo.inline && inlinePhotoId(photo.path) === id)?.path;
}

const PHOTO_LINE = /^\s*!\[[^\]\n]*\]\(photo:([^)\s]+)\)\s*$/;

/**
 * The words without lines naming a picture that is not among these ids: one whose file did not
 * come back with a restored draft. Saved without them, so nothing names a picture never filed.
 */
export function withoutUnknownInlinePhotos(text: string, known: ReadonlySet<string>): string {
  const lines = text.split('\n');
  const kept = lines.filter((line) => {
    const id = PHOTO_LINE.exec(line)?.[1];
    return id === undefined || known.has(id);
  });
  return kept.length === lines.length ? text : kept.join('\n').replace(/\n{3,}/g, '\n\n');
}
