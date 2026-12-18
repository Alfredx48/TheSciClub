import { useCallback, useState } from 'react';
import {
  drawFromStorage,
  forgetSignedUrls,
  isMemberPhoto,
  thumbPath,
  tinyPath,
} from '@/lib/chat/attachments';
import { PHOTOS_BUCKET, type PhotoSize, usePhotoUrl } from '@/lib/photos';
import { photoBroke } from '@/lib/shared-reads';

/**
 * `loading` for a photo: a copy kept on this device is drawn at once, as there is nothing to
 * download and Peers' cards stayed blank in the iPhone app (2026-12-18).
 */
export function photoLoading(url: string, eager = false): 'eager' | 'lazy' {
  return eager || url.startsWith('blob:') ? 'eager' : 'lazy';
}

/**
 * A face to draw, and what its <img> calls when it will not load: the old
 * file of a photo changed elsewhere. That face falls back to its initials,
 * its URLs are signed again next time, and kept reads are re-read (throttled).
 * A copy kept on this device that will not draw is replaced by the stored file.
 */
export function usePhoto(
  path: string | null | undefined,
  size: PhotoSize = 'full',
): { url: string | null; onError: () => void } {
  const url = usePhotoUrl(path, size);
  const [broken, setBroken] = useState<string | null>(null);
  const onError = useCallback(() => {
    if (!url || !path) return;
    if (url.startsWith('blob:')) {
      drawFromStorage(PHOTOS_BUCKET, [path, thumbPath(path), tinyPath(path)]);
      return;
    }
    setBroken(url);
    forgetSignedUrls(PHOTOS_BUCKET, [path, thumbPath(path), tinyPath(path)]);
    if (isMemberPhoto(path)) photoBroke();
  }, [url, path]);
  return { url: url === broken ? null : url, onError };
}
