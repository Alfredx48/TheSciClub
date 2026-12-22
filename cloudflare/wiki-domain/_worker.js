// wiki.ablebodied.org, whose DNS is not on Cloudflare: as cloudflare/tests-domain does for the
// test site, this Pages project holds the name by CNAME and hands every request to the Worker
// ablebodied-wiki, which .github/workflows/wiki.yml deploys on each push to main. Pages is
// deployed once, by hand:
//
//   wrangler pages deploy cloudflare/wiki-domain --project-name ablebodied-wiki --branch main

const WORKER = 'ablebodied-wiki.sciclub.workers.dev';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const shown = url.host;
    url.host = WORKER;
    const upstream = await fetch(new Request(url, request), { redirect: 'manual' });
    const response = new Response(upstream.body, upstream);
    // A redirect may name the Worker's address; send the visitor back to this one.
    const location = response.headers.get('Location');
    if (location?.includes(WORKER)) {
      response.headers.set('Location', location.replaceAll(WORKER, shown));
    }
    return response;
  },
};
