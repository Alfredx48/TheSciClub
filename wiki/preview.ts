import type { Page } from './address';
import { campOf } from './camps';
import { gameOf } from './games';
import { inUse, typeNamed } from './guides';
import { handcycleOf, isStyle } from './handcycles';
import { ITEMS } from './items';
import { detailsOf, organizationOf } from './known';
import { isSport } from './sports';

/** The picture a message app or social network shows with a link to a page. Only for the build. */
export interface Preview {
  src: string;
  width: number;
  height: number;
}

/** Without words, for every language. Apps keep it by its address: a new picture needs a new name. */
const FRONT: Preview = { src: '/preview/front.jpg', width: 1200, height: 630 };

/** The size of one of our own pictures: undefined where that cannot be read. */
export type SizeOf = (src: string) => readonly [width: number, height: number] | undefined;

function picturesOf(page: Page): (string | undefined)[] {
  const [kind, value = ''] = page.split('=');
  if (kind === 'org') {
    const organization = organizationOf(value);
    return (organization && detailsOf(organization).photos?.map(({ src }) => src)) ?? [];
  }
  if (kind === 'handcycle') return [handcycleOf(value)?.picture];
  if (kind === 'handcycles' && isStyle(value)) return [inUse('cycling', value)?.src];
  if (kind === 'item')
    return ITEMS.find(({ slug }) => slug === value)?.pictures?.map(({ src }) => src) ?? [];
  if (kind === 'equipment') {
    const type = typeNamed(value);
    return type ? [inUse(type.sport, type.id)?.src, inUse(type.sport)?.src] : [];
  }
  if (kind === 'camp') return campOf(value)?.sports.map((sport) => inUse(sport)?.src) ?? [];
  const game = kind === 'sport' && gameOf(value);
  if (game) return [inUse(game.sport, `game-${game.id}`)?.src, inUse(game.sport)?.src];
  return kind !== 'maker' && isSport(value) ? [inUse(value)?.src] : [];
}

/** The page's own picture where one is big enough and wide enough to fill the preview. */
export function previewOf(page: Page, sizeOf: SizeOf): Preview {
  for (const src of picturesOf(page)) {
    const [width, height] = (src ? sizeOf(src) : undefined) ?? [0, 1];
    if (src && width >= 600 && width / height >= 1.2 && width / height <= 2.4)
      return { src, width, height };
  }
  return FRONT;
}
