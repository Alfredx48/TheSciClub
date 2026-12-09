-- A moving GIF is sent as a short silent MP4 (src/lib/gif-video.ts), about a
-- tenth of the GIF's size. The chat bucket takes video/mp4 beside its three
-- picture types; its 2MB limit stays, so a longer loop goes up as a still.
update storage.buckets
   set allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png', 'video/mp4']
 where id = 'chat';
