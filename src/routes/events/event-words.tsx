import { inlinePhotoPath } from '@/lib/event-inline-photos';
import type { EventPhoto } from '@/lib/events';
import { PHOTOS_BUCKET } from '@/lib/photos';
import { PostBody } from '@/routes/chat/post-body';

/**
 * Words written on the event form, About it or Accessibility: formatted as a post is, its
 * @people linked, and the pictures pasted into them drawn where they were put (the owner,
 * 2026-12-04). A line naming a picture draws only one of the event's own inline pictures.
 */
export function EventWords({
  text,
  photos = [],
  title,
  className,
}: {
  text: string;
  photos?: readonly EventPhoto[] | undefined;
  /** For each picture's description: "Photograph 1 of 2 from <title>". */
  title: string;
  className?: string;
}) {
  const inline = photos.filter((photo) => photo.inline);
  return (
    <PostBody
      text={text}
      // Room between a picture and the words either side of it.
      className={`${className ?? ''} [&>*+*]:mt-3`}
      photos={inline.map((photo) => photo.path)}
      photoPath={(named) => inlinePhotoPath(named, inline)}
      bucket={PHOTOS_BUCKET}
      from={title}
    />
  );
}
