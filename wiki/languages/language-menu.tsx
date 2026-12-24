import { Check, Globe } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { hrefOf, type Page } from '../address';
import { LANGUAGE_IDS, LANGUAGES } from './languages';
import { choose } from './load';
import { languageNow } from './words';

/** The same page in another language. Each is a page of its own, so these are ordinary links. */
export function LanguageMenu({ page }: { page: Page }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const now = languageNow();
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onAway = (event: Event) => {
      if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onAway);
    document.addEventListener('focusin', onAway);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onAway);
      document.removeEventListener('focusin', onAway);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-label="Choose a language"
        onClick={() => {
          setOpen(!open);
        }}
        className="flex min-h-12 items-center gap-1.5 rounded-full px-2 font-bold text-ink hover:underline"
      >
        <Globe aria-hidden="true" className="h-5 w-5" />
        <span translate="no" className="max-sm:hidden">
          {LANGUAGES[now].name}
        </span>
        <span translate="no" className="uppercase sm:hidden">
          {now}
        </span>
      </button>
      {open && (
        <ul className="absolute right-0 z-40 mt-1 max-h-[70dvh] w-52 overflow-y-auto rounded-2xl border border-line bg-paper py-2 shadow-lg">
          {LANGUAGE_IDS.map((id) => (
            <li key={id}>
              <a
                href={hrefOf(page, '', id)}
                lang={id}
                hrefLang={id}
                translate="no"
                aria-current={id === now ? 'true' : undefined}
                onClick={() => {
                  choose(id);
                }}
                className="flex min-h-11 items-center justify-between gap-3 px-4 font-bold text-ink hover:bg-tint"
              >
                {LANGUAGES[id].name}
                {id === now && <Check aria-hidden="true" className="h-5 w-5" />}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
