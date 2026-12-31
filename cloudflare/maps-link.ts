/**
 * Where a Google Maps short link goes (maps.app.goo.gl, from a phone's
 * Share), for the event form: Google lets no other page read it, so the site
 * asks. Only Google's own short links are asked, one hop, nothing followed,
 * and only a Google Maps address is passed on, so it opens nothing else.
 * The store apps ask from their own origin, hence the open CORS header:
 * the answer is the same for everybody and public.
 */

const CODE = /^\/(?:maps\/)?[A-Za-z0-9_-]{4,64}\/?$/;

function shortLink(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !CODE.test(url.pathname)) return null;
  const inMaps = url.pathname.startsWith('/maps/');
  const known =
    url.host === 'maps.app.goo.gl' ||
    ((url.host === 'goo.gl' || url.host === 'app.goo.gl') && inMaps);
  return known ? `https://${url.host}${url.pathname}` : null;
}

function isGoogleMaps(href: string): boolean {
  try {
    const { protocol, host, pathname } = new URL(href);
    return (
      protocol === 'https:' &&
      /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/.test(host) &&
      (host.startsWith('maps.') || /^\/maps\b/.test(pathname))
    );
  } catch {
    return false;
  }
}

const answer = (status: number, url: string | null) =>
  Response.json(
    { url },
    {
      status,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex',
      },
    },
  );

export async function mapsLink(request: Request): Promise<Response> {
  const link = shortLink(new URL(request.url).searchParams.get('url') ?? '');
  if (request.method !== 'GET' || !link) return answer(400, null);
  try {
    const hop = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
    await hop.body?.cancel();
    const to = hop.headers.get('location') ?? '';
    return isGoogleMaps(to) ? answer(200, to) : answer(404, null);
  } catch {
    return answer(502, null);
  }
}
