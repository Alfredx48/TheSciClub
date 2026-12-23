import { type ComponentType, lazy } from 'react';
import type { Guide } from './guides';

/** What a page needs of its sport's guide, which is loaded with the first page about that sport. */
const FILES = import.meta.glob<Guide>('./data/guides/*.json', { import: 'default' });

/** The page, once its sport's guide has come. One for each sport: a new one each time would load again. */
export function withGuide<Props extends object>(
  Page: ComponentType<Props & { guide: Guide }>,
): Record<string, ComponentType<Props>> {
  return Object.fromEntries(
    Object.entries(FILES).map(([file, load]) => {
      const sport = file.replace(/^.*\/|\.json$/g, '');
      const Loaded = lazy(async () => {
        const guide = await load();
        return { default: (props: Props) => <Page {...props} guide={guide} /> };
      });
      return [sport, Loaded];
    }),
  );
}
