// One fixed read. Never forward client URLs, cookies, query strings or bodies.
export async function homeFirst(request: Request, url?: string, key?: string): Promise<Response> {
  const headers = {
    vary: 'Authorization',
    'cache-control': 'private, no-store',
    'content-type': 'application/json',
  };
  const error = (status: number) => new Response('{}', { status, headers });
  if (request.method !== 'POST') return error(405);
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return error(401);
  if (!url || !key || request.headers.get('apikey') !== key) return error(404);
  try {
    const response = await fetch(new URL('/rest/v1/rpc/home_first_cards', url), {
      method: 'POST',
      redirect: 'manual',
      headers: { authorization, apikey: key, 'content-type': 'application/json' },
      body: '{}',
      signal: request.signal,
    });
    // Workers only support manual or follow. Never redirect a member's credentials.
    if (response.status >= 300 && response.status < 400) return error(502);
    if (!response.ok) return error(response.status);
    return new Response(response.body, { headers });
  } catch {
    return error(502);
  }
}
