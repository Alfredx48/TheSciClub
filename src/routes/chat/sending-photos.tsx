import { Loader2 } from 'lucide-react';
import type { UploadProgress } from '@/lib/chat/attachments';

/**
 * Says that a send's photographs are going up, and which one (app feedback, 2026-12-25: nothing
 * but a faded Send said the tap had registered). By photograph, not by byte: the upload does not
 * say how much of one has gone.
 */
export function SendingPhotos({
  progress,
  noun = 'photo',
  className = '',
}: {
  progress: UploadProgress | null;
  /** As the form's own button calls them. */
  noun?: 'photo' | 'screenshot';
  className?: string;
}) {
  if (!progress) return null;
  const { current, total } = progress;
  return (
    <div role="status" className={`rounded-[11px] bg-tint px-3 py-2.5 ${className}`}>
      <p className="flex items-center gap-2 font-semibold text-[0.8125rem] text-ink">
        <Loader2
          className="h-4 w-4 flex-none animate-spin text-emphasis motion-reduce:animate-none"
          aria-hidden="true"
        />
        {total === 1 ? `Sending your ${noun}…` : `Sending ${noun} ${current} of ${total}…`}
      </p>
      <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full bg-action transition-[width] motion-safe:animate-pulse"
          style={{ width: `${String(Math.round(((current - 0.5) / total) * 100))}%` }}
        />
      </div>
    </div>
  );
}
