import type { ElementType, Key } from 'react';
import { type JSXSource, jsxDEV as reactJsxDev } from 'react/jsx-dev-runtime';
import { wordsIn } from './jsx-runtime';

export { Fragment } from './jsx-runtime';

/** The same, for `pnpm dev:wiki`. */
export const jsxDEV = (
  type: ElementType,
  props: Parameters<typeof wordsIn>[1],
  key: Key | undefined,
  several: boolean,
  source?: JSXSource,
  self?: unknown,
) => reactJsxDev(type, wordsIn(type, props), key, several, source, self);
