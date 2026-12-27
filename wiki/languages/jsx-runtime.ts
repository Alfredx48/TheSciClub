import type { ElementType, Key, ReactNode } from 'react';
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from 'react/jsx-runtime';
import { languageNow, translate, translated } from './words';

/**
 * React's own, with the texts put in the language of the page on their way in. vite.wiki.config.ts
 * has the wiki built with it, so its pages are written in English and nothing else.
 */
export { Fragment };

/** What is read out or shown of an element, besides what is in it. */
const SAID = ['alt', 'aria-label', 'aria-description', 'placeholder', 'title', 'label'] as const;

type Props = Record<string, unknown> & { children?: ReactNode };

export function wordsIn(type: ElementType, props: Props): Props {
  if (languageNow() === 'en' || (typeof type !== 'string' && type !== Fragment)) return props;
  // A component hands its texts on to such an element, and they are translated there, once.
  const next: Props = { ...props };
  if (props.translate !== 'no' && type !== 'style' && type !== 'script')
    next.children = translated(props.children);
  for (const said of SAID) {
    const text = props[said];
    if (typeof text === 'string') next[said] = translate(text);
  }
  if (!('children' in props)) delete next.children;
  return next;
}

export const jsx = (type: ElementType, props: Props, key?: Key) => {
  const next = wordsIn(type, props);
  return Array.isArray(next.children) && !Array.isArray(props.children)
    ? reactJsxs(type, next, key)
    : reactJsx(type, next, key);
};
export const jsxs = (type: ElementType, props: Props, key?: Key) =>
  reactJsxs(type, wordsIn(type, props), key);
