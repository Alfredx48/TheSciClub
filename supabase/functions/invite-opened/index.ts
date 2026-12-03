/**
 * invite-opened: the 1x1 picture invite emails used to carry (20261114030000),
 * which marked an invite opened (invites.opened_at) when a mail app loaded it.
 *
 * No longer (the owner, 2026-12-03): a tracking picture is a sign of marketing
 * mail and can send an invite to Promotions or spam, and opens were a guess
 * anyway (some mail apps load every picture by themselves, some none).
 * Invites since carry no picture. The ones already in inboxes still ask for
 * it, so it is still answered, so none shows as broken, but nothing is kept.
 *
 * No JWT: a mail app has none (config.toml).
 */

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

// A transparent GIF, 1x1.
const PIXEL = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  (c) => c.charCodeAt(0),
);

Deno.serve(
  () =>
    new Response(PIXEL, {
      headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'public, max-age=86400' },
    }),
);
