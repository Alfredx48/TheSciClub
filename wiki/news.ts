import data from './data/news.json';
import type { Details } from './organization-pages';
import type { Organization } from './organizations';

/** Where Facebook or Instagram shows the latest posts of the pages linked here to everybody. */
const SHOWN = data as Readonly<Partial<Record<string, readonly string[]>>>;

export interface Posts {
  network: 'Facebook' | 'Instagram';
  link: string;
  frame: (width: number) => { src: string; height: number };
}

const HEIGHT = 760;

/** The frame each network offers for other websites. */
function framed(network: Posts['network'], link: string): Posts['frame'] | null {
  if (network === 'Facebook')
    return (width) => {
      const src = new URL('https://www.facebook.com/plugins/page.php');
      src.search = new URLSearchParams({
        href: link,
        tabs: 'timeline',
        // It keeps the width it is given, 500 at most.
        width: String(Math.min(500, Math.max(180, Math.floor(width)))),
        height: String(HEIGHT),
        small_header: 'true',
        adapt_container_width: 'true',
      }).toString();
      return { src: src.href, height: HEIGHT };
    };
  const name = /^https?:\/\/(?:www\.)?instagram\.com\/([\w.]+)/i.exec(link)?.[1];
  if (!name) return null;
  // Its head, then two rows of three square pictures.
  return (width) => ({
    src: `https://www.instagram.com/${name.toLowerCase()}/embed/`,
    height: Math.min(HEIGHT, Math.round((width * 2) / 3) + 160),
  });
}

/** The networks whose latest posts can be shown on an organization's page. */
export function postsOf({ id }: Organization, { social = [] }: Details): Posts[] {
  return (['Instagram', 'Facebook'] as const).flatMap((network) => {
    const link = SHOWN[id]?.includes(network) && social.find(({ name }) => name === network)?.link;
    const frame = link && framed(network, link);
    return frame ? [{ network, link, frame }] : [];
  });
}
