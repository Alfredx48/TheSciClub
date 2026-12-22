/**
 * The old wiki, which still has the handcycles' own pages and the organizations' photos. It moves
 * to wiki1 on the day this one takes over its address, which is what VITE_WIKI_LIVE builds.
 */
const TODAY = 'https://wiki.ablebodied.org';
export const OLD_WIKI =
  import.meta.env.VITE_WIKI_LIVE === '1' ? 'https://wiki1.ablebodied.org' : TODAY;

/** An address on the old wiki, where the old wiki is. */
export const onOldWiki = (address: string): string => address.replace(TODAY, OLD_WIKI);
